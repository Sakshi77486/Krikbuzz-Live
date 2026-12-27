import assert from 'node:assert/strict';
import { createServer, type Server as HttpServer } from 'node:http';
import { after, before, test } from 'node:test';
import argon2 from 'argon2';
import { InningsStatus, MatchStatus, PredictionBucket, PredictionStatus } from '@prisma/client';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { createAccessToken } from '../src/auth/token.js';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';
import { createSocketServer } from '../src/realtime/socket-server.js';
import type { MatchLifecycleEvent } from '../src/simulator/demo-lifecycle.js';
import { CricketSimulator } from '../src/simulator/cricket-simulator.js';
import { isLegalDelivery } from '../src/simulator/delivery-engine.js';

let httpServer: HttpServer;
let socketServer: ReturnType<typeof createSocketServer>;
let baseUrl: string;
let socketUrl: string;
let accessToken: string;
const clients = new Set<ClientSocket>();

before(async () => {
  const user = await prisma.user.create({
    data: {
      name: 'Lifecycle Test User',
      email: `lifecycle-${process.pid}@example.com`,
      passwordHash: await argon2.hash('LifecycleTestPassword123!', {
        type: argon2.argon2id,
      }),
    },
  });
  accessToken = await createAccessToken(user);

  httpServer = createServer(app);
  socketServer = createSocketServer(httpServer, { prisma, maxConnections: 100 });
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address();
  assert.ok(address && typeof address !== 'string');
  baseUrl = `http://127.0.0.1:${address.port}`;
  socketUrl = baseUrl;
});

after(async () => {
  for (const client of clients) {
    client.disconnect();
  }
  socketServer.dispose();
  await new Promise<void>((resolve) => socketServer.io.close(() => resolve()));
  await prisma.$disconnect();
});

test('the first demo startup activates the seeded match without resetting its score', async () => {
  const before = await prisma.match.findUniqueOrThrow({
    where: { id: 'demo' },
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });
  const initialBallCount = await prisma.ball.count({ where: { matchId: 'demo' } });
  const simulator = createDemoSimulator('demo');

  try {
    assert.equal(await simulator.initialize(), true);
    const active = await prisma.match.findUniqueOrThrow({
      where: { id: 'demo' },
      include: { innings: { orderBy: { inningsNumber: 'asc' } } },
    });

    assert.equal(active.status, MatchStatus.LIVE);
    assert.equal(active.innings[0].status, InningsStatus.IN_PROGRESS);
    assert.equal(active.innings[0].runs, before.innings[0].runs);
    assert.equal(await prisma.ball.count({ where: { matchId: 'demo' } }), initialBallCount);
  } finally {
    await simulator.stop();
  }
});

test('an active demo resumes after process restart and only one lease owner can initialize', async () => {
  const first = createDemoSimulator('demo', 20, () => 0.5);
  const second = createDemoSimulator('demo', 20, () => 0.5);

  try {
    assert.equal(await first.initialize(), true);
    assert.equal(await second.initialize(), false);
  } finally {
    await second.stop();
  }

  const seqBeforeRestart = await latestSequence('demo');
  assert.ok(await first.tick());
  const nextSequence = await latestSequence('demo');
  assert.equal(nextSequence, seqBeforeRestart + 1);
  await prisma.simulatorLease.update({
    where: { id: 'demo' },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });

  const restarted = createDemoSimulator('demo', 20, () => 0.5);
  try {
    assert.equal(await restarted.initialize(), true);
    const resumed = await restarted.tick();
    assert.equal(resumed?.seq, nextSequence + 1);
    assert.equal(
      await prisma.match.count({ where: { isDemo: true, status: MatchStatus.LIVE } }),
      1,
    );
  } finally {
    await restarted.stop();
    await first.stop();
  }
});

test('completion creates a new live match, preserves settled history, and broadcasts lifecycle', async () => {
  const firstInnings = await prisma.innings.findUniqueOrThrow({
    where: { matchId_inningsNumber: { matchId: 'demo', inningsNumber: 1 } },
  });
  const user = await prisma.user.findFirstOrThrow({
    where: { email: { startsWith: `lifecycle-${process.pid}@` } },
  });
  const settledPrediction = await prisma.prediction.create({
    data: {
      userId: user.id,
      matchId: 'demo',
      inningsId: firstInnings.id,
      overNumber: 1,
      bucket: PredictionBucket.ZERO_TO_FIVE,
    },
  });
  const voidedPrediction = await prisma.prediction.create({
    data: {
      userId: user.id,
      matchId: 'demo',
      inningsId: firstInnings.id,
      overNumber: 2,
      bucket: PredictionBucket.ELEVEN_PLUS,
    },
  });

  const lifecyclePromise = connectForLifecycle();
  const { client, lifecycle } = lifecyclePromise;
  clients.add(client);
  await waitForEvent(client, 'ready');

  const simulator = createDemoSimulator('demo', 1, () => 0.5, 250);
  let event: MatchLifecycleEvent;
  try {
    assert.equal(await simulator.start(), true);
    event = await lifecycle;
    await waitForBall(event.activeMatchId);
    assert.equal(simulator.isRunning, true);
  } finally {
    await simulator.stop();
    client.disconnect();
    clients.delete(client);
  }

  const completed = await prisma.match.findUniqueOrThrow({
    where: { id: 'demo' },
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });
  const active = await prisma.match.findUniqueOrThrow({
    where: { id: event.activeMatchId },
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });
  const historicalPredictions = await prisma.prediction.findMany({
    where: { id: { in: [settledPrediction.id, voidedPrediction.id] } },
    orderBy: { overNumber: 'asc' },
  });
  const historicalBallCount = await prisma.ball.count({ where: { matchId: 'demo' } });
  const activeBalls = await prisma.ball.findMany({
    where: { matchId: active.id, inningsId: active.innings[0].id },
  });
  assert.equal(event.previousMatchId, 'demo');
  assert.equal(event.status, 'LIVE');
  assert.equal(completed.status, MatchStatus.COMPLETED);
  assert.equal(completed.innings[0].runs, 4);
  assert.equal(completed.innings[0].legalBalls, 6);
  assert.equal(completed.innings[1].runs, 5);
  assert.equal(completed.innings[1].status, InningsStatus.COMPLETED);
  assert.equal(active.status, MatchStatus.LIVE);
  assert.equal(active.isDemo, true);
  assert.ok(active.innings[0].legalBalls > 0);
  assert.equal(
    active.innings[0].runs,
    activeBalls.reduce((total, ball) => total + ball.runs, 0),
  );
  assert.equal(
    active.innings[0].legalBalls,
    activeBalls.filter((ball) => isLegalDelivery(ball.extraType)).length,
  );
  assert.equal(historicalPredictions[0].status, PredictionStatus.SETTLED);
  assert.equal(historicalPredictions[0].points, 10);
  assert.equal(historicalPredictions[1].status, PredictionStatus.VOID);
  assert.equal(historicalPredictions[1].points, null);
  assert.equal(await prisma.ball.count({ where: { matchId: 'demo' } }), historicalBallCount);
  assert.equal(await prisma.user.count({ where: { id: user.id } }), 1);
  assert.equal(await prisma.match.count({ where: { isDemo: true, status: MatchStatus.LIVE } }), 1);

  const rejectedPrediction = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ inningsNumber: 1, overNumber: 1, bucket: '0-5' }),
  });
  assert.equal(rejectedPrediction.status, 409);

  const restarted = createDemoSimulator('demo', 1);
  try {
    assert.equal(await restarted.initialize(), true);
    const matches = await prisma.match.findMany({
      where: { isDemo: true, status: { in: [MatchStatus.LIVE, MatchStatus.UPCOMING] } },
    });
    assert.deepEqual(
      matches.map((match) => match.id),
      [event.activeMatchId],
    );
  } finally {
    await restarted.stop();
  }
});

function createDemoSimulator(
  matchId: string,
  oversPerInnings = 20,
  random: () => number = Math.random,
  intervalMs = 3000,
): CricketSimulator {
  return new CricketSimulator({
    prisma,
    matchId,
    intervalMs,
    oversPerInnings,
    random,
    continuousDemo: true,
    broadcast: socketServer.broadcastBall,
    broadcastPredictionResult: socketServer.broadcastPredictionResult,
    broadcastLeaderboard: socketServer.broadcastLeaderboard,
    broadcastLifecycle: socketServer.broadcastLifecycle,
  });
}

function connectForLifecycle(): {
  client: ClientSocket;
  lifecycle: Promise<MatchLifecycleEvent>;
} {
  const client = io(socketUrl, {
    transports: ['websocket'],
    reconnection: false,
    auth: { matchId: 'demo', since: 0, token: accessToken },
  });
  const lifecycle = new Promise<MatchLifecycleEvent>((resolve, reject) => {
    client.once('match_lifecycle', resolve);
    client.once('connect_error', reject);
  });
  return { client, lifecycle };
}

function waitForEvent(client: ClientSocket, eventName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    client.once(eventName, () => resolve());
    client.once('connect_error', reject);
  });
}

async function latestSequence(matchId: string): Promise<number> {
  const latest = await prisma.ball.aggregate({
    where: { matchId },
    _max: { seq: true },
  });
  return latest._max.seq ?? 0;
}

async function waitForBall(matchId: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if ((await prisma.ball.count({ where: { matchId } })) > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`The continuous simulator did not deliver for match "${matchId}".`);
}
