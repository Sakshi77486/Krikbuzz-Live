import assert from 'node:assert/strict';
import { createServer, type Server as HttpServer } from 'node:http';
import { after, before, test } from 'node:test';
import argon2 from 'argon2';
import { ExtraType, InningsStatus, MatchStatus, TeamSide, WicketType } from '@prisma/client';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { createAccessToken } from '../src/auth/token.js';
import {
  generateDelivery,
  getBallPosition,
  isLegalDelivery,
} from '../src/simulator/delivery-engine.js';
import { CricketSimulator } from '../src/simulator/cricket-simulator.js';
import { createSocketServer, loadPersistedBallEvents } from '../src/realtime/socket-server.js';
import type { BallEvent } from '../src/realtime/ball-event.js';
import { prisma } from '../src/prisma.js';

const socketMatchId = 'socket-simulator-test';
const clients = new Set<ClientSocket>();

let httpServer: HttpServer;
let socketServer: ReturnType<typeof createSocketServer>;
let socketUrl: string;
let accessToken: string;
let replayGate: ReplayGate | undefined;

interface ReplayGate {
  started: () => void;
  startedPromise: Promise<void>;
  release: () => void;
  releasePromise: Promise<void>;
}

interface ConnectedClient {
  socket: ClientSocket;
  events: BallEvent[];
  connected: Promise<void>;
  ready: Promise<{ matchId: string; lastSeq: number }>;
}

before(async () => {
  const socketMatch = await createTestMatch(socketMatchId);
  await createBall(socketMatch.id, socketMatch.innings[0].id, 1);
  await createBall(socketMatch.id, socketMatch.innings[0].id, 2);

  const user = await prisma.user.create({
    data: {
      name: 'Socket Test User',
      email: `socket-${process.pid}@example.com`,
      passwordHash: await argon2.hash('SocketTestPassword123!', { type: argon2.argon2id }),
    },
  });
  accessToken = await createAccessToken(user);

  httpServer = createServer();
  socketServer = createSocketServer(httpServer, {
    prisma,
    maxConnections: 100,
    loadReplay: async (matchId, since) => {
      const gate = replayGate;
      if (gate) {
        replayGate = undefined;
        gate.started();
        await gate.releasePromise;
      }
      return loadPersistedBallEvents(prisma, matchId, since);
    },
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });

  const address = httpServer.address();
  assert.ok(address && typeof address !== 'string');
  socketUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  for (const client of clients) {
    client.disconnect();
  }
  socketServer.dispose();
  await new Promise<void>((resolve) => socketServer.io.close(() => resolve()));
  await prisma.$disconnect();
});

test('legal delivery accounting and over position use whole legal balls', () => {
  assert.equal(isLegalDelivery(ExtraType.NONE), true);
  assert.equal(getBallPosition(0).overNumber, 1);
  assert.equal(getBallPosition(0).ballNumber, 1);
  assert.deepEqual(getBallPosition(5), { overNumber: 1, ballNumber: 6 });
  assert.deepEqual(getBallPosition(6), { overNumber: 2, ballNumber: 1 });
});

test('wide accounting does not add a legal ball', () => {
  const wide = generateDelivery(() => 0.02);

  assert.equal(wide.extraType, ExtraType.WIDE);
  assert.equal(wide.extras, 1);
  assert.equal(wide.batterRuns, 0);
  assert.equal(isLegalDelivery(wide.extraType), false);
});

test('no-ball accounting does not add a legal ball', () => {
  const noBall = generateDelivery(() => 0.05);

  assert.equal(noBall.extraType, ExtraType.NO_BALL);
  assert.equal(noBall.extras, 1);
  assert.equal(isLegalDelivery(noBall.extraType), false);
});

test('byes and leg-byes are legal deliveries and recorded as extras', () => {
  const bye = generateDelivery(() => 0.1);
  const legBye = generateDelivery(() => 0.14);

  assert.equal(bye.extraType, ExtraType.BYE);
  assert.equal(bye.extras, 1);
  assert.equal(isLegalDelivery(bye.extraType), true);
  assert.equal(legBye.extraType, ExtraType.LEG_BYE);
  assert.equal(legBye.extras, 1);
  assert.equal(isLegalDelivery(legBye.extraType), true);
});

test('wickets are represented separately from runs', () => {
  const wicket = generateDelivery(() => 0.98);

  assert.equal(wicket.wicketType, WicketType.BOWLED);
  assert.equal(wicket.batterRuns, 0);
  assert.equal(wicket.extras, 0);
});

test('boundaries award four or six batter runs', () => {
  assert.equal(generateDelivery(() => 0.8).batterRuns, 4);
  assert.equal(generateDelivery(() => 0.9).batterRuns, 6);
});

test('persisted deliveries update innings totals before broadcasting', async () => {
  const match = await createTestMatch('accounting-simulator-test');
  const values = [0.5, 0.02, 0.05, 0.1, 0.14, 0.8, 0.98];
  const broadcasts: BallEvent[] = [];
  const simulator = createSimulator(
    match.id,
    () => values.shift() ?? 0.5,
    async (event) => {
      const [ball, innings] = await Promise.all([
        prisma.ball.findUnique({
          where: { matchId_seq: { matchId: event.matchId, seq: event.seq } },
        }),
        prisma.innings.findFirst({
          where: { matchId: event.matchId, inningsNumber: event.innings },
        }),
      ]);
      assert.ok(ball);
      assert.ok(innings);
      assert.ok(innings.legalBalls >= 0);
      broadcasts.push(event);
    },
  );

  assert.equal(await simulator.initialize(), true);
  for (let index = 0; index < 7; index += 1) {
    assert.ok(await simulator.tick());
  }

  const innings = await prisma.innings.findFirstOrThrow({
    where: { matchId: match.id, inningsNumber: 1 },
  });
  const balls = await prisma.ball.findMany({
    where: { matchId: match.id },
    orderBy: { seq: 'asc' },
  });

  assert.equal(innings.runs, 9);
  assert.equal(innings.extras, 4);
  assert.equal(innings.legalBalls, 5);
  assert.equal(innings.wickets, 1);
  assert.equal(broadcasts.length, 7);
  assert.deepEqual(
    balls.map((ball) => ball.seq),
    [1, 2, 3, 4, 5, 6, 7],
  );
  assert.equal(balls[1].extraType, ExtraType.WIDE);
  assert.equal(balls[2].extraType, ExtraType.NO_BALL);
  assert.equal(balls[5].batterRuns, 4);
  assert.equal(balls[6].wicketType, WicketType.BOWLED);
  assert.equal(balls[6].overNumber, 1);
  assert.equal(balls[6].ballNumber, 5);
});

test('overs complete on legal-ball counts and match stops after two innings', async () => {
  const match = await createTestMatch('completion-simulator-test');
  const simulator = createSimulator(
    match.id,
    () => 0.2,
    () => {},
    1,
  );

  assert.equal(await simulator.initialize(), true);
  for (let index = 0; index < 6; index += 1) {
    assert.ok(await simulator.tick());
  }

  const firstInnings = await prisma.innings.findFirstOrThrow({
    where: { matchId: match.id, inningsNumber: 1 },
  });
  const secondInnings = await prisma.innings.findFirstOrThrow({
    where: { matchId: match.id, inningsNumber: 2 },
  });
  assert.equal(firstInnings.status, InningsStatus.COMPLETED);
  assert.equal(firstInnings.legalBalls, 6);
  assert.equal(secondInnings.status, InningsStatus.IN_PROGRESS);

  for (let index = 0; index < 6; index += 1) {
    assert.ok(await simulator.tick());
  }

  const completedMatch = await prisma.match.findUniqueOrThrow({
    where: { id: match.id },
  });
  assert.equal(completedMatch.status, MatchStatus.COMPLETED);
  assert.equal(await simulator.tick(), null);
  assert.equal(await prisma.ball.count({ where: { matchId: match.id } }), 12);
});

test('ten wickets complete an innings without producing an eleventh wicket', async () => {
  const match = await createTestMatch('wickets-simulator-test');
  const simulator = createSimulator(
    match.id,
    () => 0.98,
    () => {},
  );

  assert.equal(await simulator.initialize(), true);
  for (let index = 0; index < 10; index += 1) {
    assert.ok(await simulator.tick());
  }

  const firstInnings = await prisma.innings.findFirstOrThrow({
    where: { matchId: match.id, inningsNumber: 1 },
  });
  const secondInnings = await prisma.innings.findFirstOrThrow({
    where: { matchId: match.id, inningsNumber: 2 },
  });

  assert.equal(firstInnings.wickets, 10);
  assert.equal(firstInnings.status, InningsStatus.COMPLETED);
  assert.equal(secondInnings.status, InningsStatus.IN_PROGRESS);
  const firstSecondInningsBall = await simulator.tick();
  assert.equal(firstSecondInningsBall?.innings, 2);
  assert.equal(firstSecondInningsBall?.seq, 11);
});

test('sequence numbers stay unique and a new simulator restores persisted state', async () => {
  const match = await createTestMatch('recovery-simulator-test');
  const first = createSimulator(
    match.id,
    () => 0.5,
    () => {},
  );
  const second = createSimulator(
    match.id,
    () => 0.5,
    () => {},
  );

  assert.equal(await first.initialize(), true);
  const concurrentDeliveries = await Promise.all([first.tick(), second.tick()]);
  assert.deepEqual(concurrentDeliveries.map((event) => event?.seq).sort(), [1, 2]);

  const restarted = createSimulator(
    match.id,
    () => 0.5,
    () => {},
  );
  assert.equal(await restarted.initialize(), true);
  const recoveredDelivery = await restarted.tick();
  assert.equal(recoveredDelivery?.seq, 3);

  const sequences = await prisma.ball.findMany({
    where: { matchId: match.id },
    orderBy: { seq: 'asc' },
    select: { seq: true },
  });
  assert.deepEqual(
    sequences.map((ball) => ball.seq),
    [1, 2, 3],
  );
});

test('only one simulator loop can be started in a server process', async () => {
  const match = await createTestMatch('loop-simulator-test');
  const first = createSimulator(
    match.id,
    () => 0.5,
    () => {},
  );
  const second = createSimulator(
    match.id,
    () => 0.5,
    () => {},
  );

  const starts = await Promise.all([first.start(), second.start()]);
  assert.equal(starts.filter(Boolean).length, 1);
  assert.equal(Number(first.isRunning) + Number(second.isRunning), 1);
  first.stop();
  second.stop();
  assert.equal(first.isRunning || second.isRunning, false);
  assert.equal(await prisma.ball.count({ where: { matchId: match.id } }), 0);
});

test('the active simulator schedules deliveries and stop cancels its timer', async () => {
  const match = await createTestMatch('timer-simulator-test');
  let firstDelivery!: () => void;
  const deliveryPersisted = new Promise<void>((resolve) => {
    firstDelivery = resolve;
  });
  const simulator = new CricketSimulator({
    prisma,
    matchId: match.id,
    intervalMs: 250,
    oversPerInnings: 20,
    random: () => 0.5,
    broadcast: () => firstDelivery(),
  });

  assert.equal(await simulator.start(), true);
  let timeout: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      deliveryPersisted,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Simulator did not deliver within the expected interval.')),
          2000,
        );
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
  simulator.stop();
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.equal(await prisma.ball.count({ where: { matchId: match.id } }), 1);
  assert.equal(simulator.isRunning, false);
});

test('socket connections replay persisted balls in ascending order', async () => {
  const client = connectClient(1);
  clients.add(client.socket);

  const [ready] = await Promise.all([client.ready, client.connected]);

  assert.equal(ready.lastSeq, 2);
  assert.deepEqual(
    client.events.map((event) => event.seq),
    [2],
  );
  client.socket.disconnect();
  clients.delete(client.socket);
});

test('reconnecting with the last sequence replays each missed ball once', async () => {
  const initial = connectClient(0);
  clients.add(initial.socket);
  const initialReady = await Promise.all([initial.ready, initial.connected]).then(
    ([ready]) => ready,
  );
  assert.equal(initialReady.lastSeq, 2);
  initial.socket.disconnect();
  clients.delete(initial.socket);

  const simulator = createSimulator(socketMatchId, () => 0.5, socketServer.broadcastBall);
  assert.equal(await simulator.initialize(), true);
  const newBall = await simulator.tick();
  assert.equal(newBall?.seq, 3);

  const reconnected = connectClient(initialReady.lastSeq);
  clients.add(reconnected.socket);
  const ready = await Promise.all([reconnected.ready, reconnected.connected]).then(
    ([connectionReady]) => connectionReady,
  );

  assert.equal(ready.lastSeq, 3);
  assert.deepEqual(
    reconnected.events.map((event) => event.seq),
    [3],
  );
  reconnected.socket.disconnect();
  clients.delete(reconnected.socket);
});

test('live delivery overlapping replay is emitted once', async () => {
  const gate = createReplayGate();
  replayGate = gate;
  const client = connectClient(3);
  clients.add(client.socket);

  await client.connected;
  await gate.startedPromise;

  const simulator = createSimulator(socketMatchId, () => 0.5, socketServer.broadcastBall);
  const event = await simulator.tick();
  assert.equal(event?.seq, 4);
  gate.release();

  const ready = await client.ready;
  assert.equal(ready.lastSeq, 4);
  assert.deepEqual(
    client.events.map((ball) => ball.seq),
    [4],
  );
  client.socket.disconnect();
  clients.delete(client.socket);
});

test('broadcast delivers one persisted event to 50 simultaneous clients', async () => {
  const since = await latestSequence(socketMatchId);
  const connectedClients = Array.from({ length: 50 }, () => connectClient(since));
  for (const client of connectedClients) {
    clients.add(client.socket);
  }

  const readyStates = await Promise.all(
    connectedClients.map(async (client) => {
      await client.connected;
      return client.ready;
    }),
  );
  assert.equal(readyStates.length, 50);
  for (const state of readyStates) {
    assert.equal(state.matchId, socketMatchId);
    assert.equal(state.lastSeq, since);
  }

  const simulator = createSimulator(socketMatchId, () => 0.5, socketServer.broadcastBall);
  const event = await simulator.tick();
  assert.ok(event);
  const received = await Promise.all(
    connectedClients.map((client) => waitForBall(client, event.seq)),
  );

  assert.equal(received.length, 50);
  for (const client of connectedClients) {
    assert.equal(client.events.filter((ball) => ball.seq === event.seq).length, 1);
    client.socket.disconnect();
    clients.delete(client.socket);
  }
});

test('socket connection parameters and JWTs are validated', async () => {
  const invalidToken = io(socketUrl, {
    transports: ['websocket'],
    reconnection: false,
    auth: { matchId: socketMatchId, since: 0, token: 'invalid-token' },
  });
  clients.add(invalidToken);
  const error = await new Promise<Error>((resolve, reject) => {
    invalidToken.once('connect_error', resolve);
    invalidToken.once('connect', () => reject(new Error('Invalid token was accepted.')));
  });

  assert.match(error.message, /Connection rejected/);
  invalidToken.disconnect();
  clients.delete(invalidToken);

  const invalidCursor = io(socketUrl, {
    transports: ['websocket'],
    reconnection: false,
    auth: { matchId: socketMatchId, since: -1, token: accessToken },
  });
  clients.add(invalidCursor);
  const cursorError = await new Promise<Error>((resolve, reject) => {
    invalidCursor.once('connect_error', resolve);
    invalidCursor.once('connect', () => reject(new Error('Invalid cursor was accepted.')));
  });

  assert.match(cursorError.message, /Connection rejected/);
  invalidCursor.disconnect();
  clients.delete(invalidCursor);
});

function createSimulator(
  matchId: string,
  random: () => number,
  broadcast: (event: BallEvent) => void | Promise<void>,
  oversPerInnings = 20,
): CricketSimulator {
  return new CricketSimulator({
    prisma,
    matchId,
    intervalMs: 3000,
    oversPerInnings,
    random,
    broadcast,
  });
}

async function createTestMatch(id: string) {
  return prisma.match.create({
    data: {
      id,
      title: 'Isolated Simulator Test',
      teamAName: 'Test Team A',
      teamAShortName: 'TSTA',
      teamBName: 'Test Team B',
      teamBShortName: 'TSTB',
      innings: {
        create: [
          {
            inningsNumber: 1,
            battingTeam: TeamSide.TEAM_A,
            bowlingTeam: TeamSide.TEAM_B,
          },
          {
            inningsNumber: 2,
            battingTeam: TeamSide.TEAM_B,
            bowlingTeam: TeamSide.TEAM_A,
          },
        ],
      },
      status: MatchStatus.UPCOMING,
    },
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });
}

async function createBall(matchId: string, inningsId: string, seq: number) {
  return prisma.ball.create({
    data: {
      id: `${matchId}-ball-${seq}`,
      matchId,
      inningsId,
      seq,
      overNumber: 1,
      ballNumber: seq,
      batter: 'Test Batter',
      bowler: 'Test Bowler',
    },
  });
}

function connectClient(since: number): ConnectedClient {
  const socket = io(socketUrl, {
    transports: ['websocket'],
    reconnection: false,
    auth: { matchId: socketMatchId, since, token: accessToken },
  });
  const events: BallEvent[] = [];
  socket.on('ball', (event: BallEvent) => events.push(event));

  const connected = new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  const ready = new Promise<{ matchId: string; lastSeq: number }>((resolve, reject) => {
    socket.once('ready', resolve);
    socket.once('connect_error', reject);
  });

  return { socket, events, connected, ready };
}

function waitForBall(client: ConnectedClient, seq: number): Promise<BallEvent> {
  const existing = client.events.find((event) => event.seq === seq);
  if (existing) {
    return Promise.resolve(existing);
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      client.socket.off('ball', onBall);
      reject(new Error(`Timed out waiting for ball sequence ${seq}.`));
    }, 5000);
    const onBall = (event: BallEvent) => {
      if (event.seq === seq) {
        clearTimeout(timeout);
        client.socket.off('ball', onBall);
        resolve(event);
      }
    };
    client.socket.on('ball', onBall);
  });
}

function createReplayGate(): ReplayGate {
  let start!: () => void;
  let release!: () => void;
  const startedPromise = new Promise<void>((resolve) => {
    start = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    started: start,
    startedPromise,
    release,
    releasePromise,
  };
}

async function latestSequence(matchId: string): Promise<number> {
  const latest = await prisma.ball.aggregate({
    where: { matchId },
    _max: { seq: true },
  });
  return latest._max.seq ?? 0;
}
