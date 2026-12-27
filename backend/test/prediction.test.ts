import assert from 'node:assert/strict';
import { createServer, type Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ExtraType, MatchStatus, TeamSide } from '@prisma/client';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { createAccessToken } from '../src/auth/token.js';
import { app } from '../src/app.js';
import { createSocketServer } from '../src/realtime/socket-server.js';
import type { LeaderboardEvent, PredictionResultEvent } from '../src/realtime/prediction-event.js';
import { CricketSimulator } from '../src/simulator/cricket-simulator.js';
import { getLeaderboard, settlePredictionsForOver } from '../src/predictions/scoring.js';
import { prisma } from '../src/prisma.js';

let httpServer: HttpServer;
let socketServer: ReturnType<typeof createSocketServer>;
let baseUrl: string;
let socketUrl: string;

before(async () => {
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
  socketServer.dispose();
  await new Promise<void>((resolve) => socketServer.io.close(() => resolve()));
  await prisma.$disconnect();
});

test('prediction routes require an authenticated user', async () => {
  const match = await createMatch('prediction-unauthorized');
  const payload = { inningsNumber: 1, overNumber: 1, bucket: '0-5' };
  const postResponse = await post(`/api/matches/${match.id}/predictions`, payload);
  const getResponse = await fetch(
    `${baseUrl}/api/matches/${match.id}/predictions/me?inningsNumber=1`,
  );

  assert.equal(postResponse.status, 401);
  assert.equal(getResponse.status, 401);
});

test('prediction submission returns the selected bucket and rejects duplicates', async () => {
  const match = await createMatch('prediction-duplicate');
  const account = await createAccount('Predictor');
  const payload = { inningsNumber: 1, overNumber: 1, bucket: '6-10' };
  const first = await post(`/api/matches/${match.id}/predictions`, payload, account.token);
  const firstBody = await first.json();
  const duplicate = await post(`/api/matches/${match.id}/predictions`, payload, account.token);
  const duplicateBody = await duplicate.json();

  assert.equal(first.status, 201);
  assert.equal(firstBody.data.prediction.bucket, '6-10');
  assert.equal(firstBody.data.prediction.points, null);
  assert.equal(firstBody.data.prediction.locked, false);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicateBody.error.code, 'PREDICTION_ALREADY_EXISTS');

  const ownPredictions = await fetch(
    `${baseUrl}/api/matches/${match.id}/predictions/me?inningsNumber=1`,
    { headers: { authorization: `Bearer ${account.token}` } },
  );
  const ownBody = await ownPredictions.json();
  assert.equal(ownPredictions.status, 200);
  assert.equal(ownBody.data.predictions[0].bucket, '6-10');
  assert.equal(ownBody.data.suggestedOver, 1);
});

test('prediction input, match, and innings are validated', async () => {
  const match = await createMatch('prediction-validation', false);
  const account = await createAccount('Validation Predictor');
  const invalidBucket = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 1, overNumber: 1, bucket: '7-10' },
    account.token,
  );
  const invalidInnings = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 3, overNumber: 1, bucket: '0-5' },
    account.token,
  );
  const missingInnings = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 2, overNumber: 1, bucket: '0-5' },
    account.token,
  );
  const missingMatch = await post(
    '/api/matches/no-such-match/predictions',
    { inningsNumber: 1, overNumber: 1, bucket: '0-5' },
    account.token,
  );

  assert.equal(invalidBucket.status, 400);
  assert.equal(invalidInnings.status, 400);
  assert.equal(missingInnings.status, 404);
  assert.equal(missingMatch.status, 404);
});

test('a prediction is locked once any delivery in its target over is persisted', async () => {
  const match = await createMatch('prediction-locked');
  const account = await createAccount('Locked Predictor');
  await prisma.ball.create({
    data: {
      matchId: match.id,
      inningsId: match.innings[0].id,
      seq: 1,
      overNumber: 1,
      ballNumber: 1,
      batter: 'Test batter',
      bowler: 'Test bowler',
      runs: 2,
      extras: 2,
      extraType: ExtraType.WIDE,
    },
  });

  const response = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 1, overNumber: 1, bucket: '0-5' },
    account.token,
  );
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.equal(body.error.code, 'PREDICTION_LOCKED');
});

test('predictions are limited to the next unstarted over', async () => {
  const match = await createMatch('prediction-next-over');
  const account = await createAccount('Next Over Predictor');
  const unavailable = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 1, overNumber: 3, bucket: '0-5' },
    account.token,
  );
  assert.equal(unavailable.status, 409);
  assert.equal((await unavailable.json()).error.code, 'PREDICTION_OVER_UNAVAILABLE');

  await prisma.ball.create({
    data: {
      matchId: match.id,
      inningsId: match.innings[0].id,
      seq: 1,
      overNumber: 1,
      ballNumber: 1,
      batter: 'Test batter',
      bowler: 'Test bowler',
    },
  });
  const locked = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 1, overNumber: 1, bucket: '0-5' },
    account.token,
  );
  const next = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 1, overNumber: 2, bucket: '0-5' },
    account.token,
  );

  assert.equal(locked.status, 409);
  assert.equal((await locked.json()).error.code, 'PREDICTION_LOCKED');
  assert.equal(next.status, 201);
});

test('concurrent submissions create at most one prediction', async () => {
  const match = await createMatch('prediction-concurrent');
  const account = await createAccount('Concurrent Predictor');
  const payload = { inningsNumber: 1, overNumber: 1, bucket: '11+' };
  const responses = await Promise.all([
    post(`/api/matches/${match.id}/predictions`, payload, account.token),
    post(`/api/matches/${match.id}/predictions`, payload, account.token),
  ]);

  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  assert.equal(
    await prisma.prediction.count({
      where: { userId: account.id, matchId: match.id, overNumber: 1 },
    }),
    1,
  );
});

test('scoring includes extras, awards exact and adjacent points, and is idempotent', async () => {
  const match = await createMatch('prediction-scoring');
  const exact = await createAccount('Exact Scorer');
  const adjacentLow = await createAccount('Adjacent Low');
  const adjacentHigh = await createAccount('Adjacent High');
  await Promise.all([
    createPrediction(match.id, match.innings[0].id, exact.id, 1, '6-10'),
    createPrediction(match.id, match.innings[0].id, adjacentLow.id, 1, '0-5'),
    createPrediction(match.id, match.innings[0].id, adjacentHigh.id, 1, '11+'),
  ]);
  await createOverBalls(match.id, match.innings[0].id, 1, [2, 4, 0, 0, 0, 0, 0]);

  const firstSettlement = await prisma.$transaction((transaction) =>
    settlePredictionsForOver(transaction, match.id, match.innings[0].id, 1, 1),
  );
  const secondSettlement = await prisma.$transaction((transaction) =>
    settlePredictionsForOver(transaction, match.id, match.innings[0].id, 1, 1),
  );
  const innings = await prisma.innings.findUniqueOrThrow({
    where: { id: match.innings[0].id },
  });

  assert.deepEqual(
    firstSettlement.map((result) => result.points).sort((left, right) => left - right),
    [3, 3, 10],
  );
  assert.equal(secondSettlement.length, 0);
  assert.equal(innings.runs, 6);
  assert.equal(innings.extras, 2);
  assert.equal(innings.legalBalls, 6);
  assert.equal(await prisma.prediction.count({ where: { matchId: match.id, points: null } }), 0);
});

test('incorrect prediction scores zero and leaderboard is ordered by persisted points', async () => {
  const match = await createMatch('prediction-leaderboard');
  const exact = await createAccount('Leaderboard Winner');
  const adjacent = await createAccount('Leaderboard Second');
  const incorrect = await createAccount('Leaderboard Third');
  await Promise.all([
    createPrediction(match.id, match.innings[0].id, exact.id, 1, '11+'),
    createPrediction(match.id, match.innings[0].id, adjacent.id, 1, '6-10'),
    createPrediction(match.id, match.innings[0].id, incorrect.id, 1, '0-5'),
  ]);
  await createOverBalls(match.id, match.innings[0].id, 1, [2, 2, 2, 2, 2, 2]);
  await prisma.$transaction((transaction) =>
    settlePredictionsForOver(transaction, match.id, match.innings[0].id, 1, 1),
  );

  const response = await fetch(`${baseUrl}/api/matches/${match.id}/leaderboard`);
  const body = await response.json();
  const directLeaderboard = await getLeaderboard(prisma, match.id);

  assert.equal(response.status, 200);
  assert.deepEqual(
    body.data.leaderboard.map((entry: { userId: string; points: number; rank: number }) => [
      entry.userId,
      entry.points,
      entry.rank,
    ]),
    [
      [exact.id, 10, 1],
      [adjacent.id, 3, 2],
      [incorrect.id, 0, 3],
    ],
  );
  assert.deepEqual(directLeaderboard, body.data.leaderboard);
});

test('committed prediction results and leaderboard updates are broadcast to match clients', async () => {
  const match = await createMatch('prediction-socket');
  const account = await createAccount('Socket Predictor');
  const response = await post(
    `/api/matches/${match.id}/predictions`,
    { inningsNumber: 1, overNumber: 1, bucket: '11+' },
    account.token,
  );
  assert.equal(response.status, 201);

  const client = io(socketUrl, {
    transports: ['websocket'],
    reconnection: false,
    auth: { matchId: match.id, since: 0, token: account.token },
  });
  try {
    await waitForEvent(client, 'ready');
    const resultPromise = waitForCommittedResult(client);
    const leaderboardPromise = waitForCommittedLeaderboard(client);
    const simulator = new CricketSimulator({
      prisma,
      matchId: match.id,
      intervalMs: 3000,
      oversPerInnings: 20,
      random: () => 0.8,
      broadcast: socketServer.broadcastBall,
      broadcastPredictionResult: socketServer.broadcastPredictionResult,
      broadcastLeaderboard: socketServer.broadcastLeaderboard,
    });

    assert.equal(await simulator.initialize(), true);
    for (let index = 0; index < 6; index += 1) {
      assert.ok(await simulator.tick());
    }

    const [result, leaderboard] = await Promise.all([resultPromise, leaderboardPromise]);
    assert.equal(result.points, 10);
    assert.equal(result.actualBucket, '11+');
    assert.equal(leaderboard.entries[0].userId, account.id);
    assert.equal(leaderboard.entries[0].points, 10);
  } finally {
    client.disconnect();
  }
});

async function createMatch(prefix: string, includeSecondInnings = true) {
  const id = `${prefix}-${randomUUID().slice(0, 8)}`;
  return prisma.match.create({
    data: {
      id,
      title: 'Isolated Prediction Test',
      teamAName: 'Test Team A',
      teamAShortName: 'TSTA',
      teamBName: 'Test Team B',
      teamBShortName: 'TSTB',
      status: MatchStatus.UPCOMING,
      innings: {
        create: [
          {
            inningsNumber: 1,
            battingTeam: TeamSide.TEAM_A,
            bowlingTeam: TeamSide.TEAM_B,
          },
          ...(includeSecondInnings
            ? [
                {
                  inningsNumber: 2,
                  battingTeam: TeamSide.TEAM_B,
                  bowlingTeam: TeamSide.TEAM_A,
                },
              ]
            : []),
        ],
      },
    },
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });
}

async function createAccount(name: string) {
  const idSuffix = randomUUID();
  const user = await prisma.user.create({
    data: {
      name,
      email: `${idSuffix}@example.com`,
      passwordHash: 'isolated-test-password-hash',
    },
    select: { id: true, name: true },
  });
  return { ...user, token: await createAccessToken({ id: user.id, role: 'USER' }) };
}

async function createPrediction(
  matchId: string,
  inningsId: string,
  userId: string,
  overNumber: number,
  bucket: '0-5' | '6-10' | '11+',
) {
  const mapped = { '0-5': 'ZERO_TO_FIVE', '6-10': 'SIX_TO_TEN', '11+': 'ELEVEN_PLUS' } as const;
  return prisma.prediction.create({
    data: {
      matchId,
      inningsId,
      userId,
      overNumber,
      bucket: mapped[bucket],
    },
  });
}

async function createOverBalls(
  matchId: string,
  inningsId: string,
  overNumber: number,
  runs: number[],
) {
  for (const [index, totalRuns] of runs.entries()) {
    const isWide = index === 0 && totalRuns > 0;
    await prisma.ball.create({
      data: {
        matchId,
        inningsId,
        seq: index + 1,
        overNumber,
        ballNumber: Math.min(index + 1, 6),
        batter: 'Test batter',
        bowler: 'Test bowler',
        runs: totalRuns,
        batterRuns: isWide ? 0 : totalRuns,
        extras: isWide ? totalRuns : 0,
        extraType: isWide ? ExtraType.WIDE : ExtraType.NONE,
      },
    });
  }
}

async function post(path: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function waitForEvent<T>(socket: ClientSocket, eventName: string): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.once(eventName, resolve as (...args: never[]) => void);
    socket.once('connect_error', reject);
  });
}

function waitForCommittedResult(socket: ClientSocket): Promise<PredictionResultEvent> {
  return new Promise((resolve, reject) => {
    socket.once('prediction_result', (event: PredictionResultEvent) => {
      void prisma.prediction
        .findUniqueOrThrow({ where: { id: event.predictionId } })
        .then((prediction) => {
          assert.equal(prediction.points, event.points);
          resolve(event);
        })
        .catch(reject);
    });
    socket.once('connect_error', reject);
  });
}

function waitForCommittedLeaderboard(socket: ClientSocket): Promise<LeaderboardEvent> {
  return new Promise((resolve, reject) => {
    socket.once('leaderboard', (event: LeaderboardEvent) => {
      void prisma.prediction
        .findFirstOrThrow({
          where: { matchId: event.matchId, points: { not: null } },
        })
        .then((prediction) => {
          assert.notEqual(prediction.points, null);
          resolve(event);
        })
        .catch(reject);
    });
    socket.once('connect_error', reject);
  });
}
