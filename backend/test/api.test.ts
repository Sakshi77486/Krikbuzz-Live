import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';

let server: Server;
let baseUrl: string;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', resolve);
  });

  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  baseUrl = `http://127.0.0.1:${(address as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await prisma.$disconnect();
});

test('health endpoint remains available', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body, { status: 'ok' });
});

test('signup creates a public user and returns an access token', async () => {
  const email = createEmail();
  const response = await post('/api/auth/signup', {
    name: '  User Name  ',
    email: email.toUpperCase(),
    password: 'StrongPassword123!',
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.data.user.email, email);
  assert.equal(body.data.user.name, 'User Name');
  assert.equal(body.data.user.role, 'USER');
  assert.equal(typeof body.data.accessToken, 'string');
  assert.equal('passwordHash' in body.data.user, false);
});

test('signup rejects an existing email regardless of case', async () => {
  const email = createEmail();
  const account = {
    name: 'Duplicate User',
    email,
    password: 'StrongPassword123!',
  };

  assert.equal((await post('/api/auth/signup', account)).status, 201);
  const response = await post('/api/auth/signup', { ...account, email: email.toUpperCase() });
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.equal(body.error.code, 'EMAIL_ALREADY_EXISTS');
});

test('login accepts correct credentials and does not return the password hash', async () => {
  const account = await createAccount();
  const response = await post('/api/auth/login', {
    email: account.email,
    password: account.password,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data.user.email, account.email);
  assert.equal(typeof body.data.accessToken, 'string');
  assert.equal('passwordHash' in body.data.user, false);
});

test('login rejects an incorrect password', async () => {
  const account = await createAccount();
  const response = await post('/api/auth/login', {
    email: account.email,
    password: 'IncorrectPassword123!',
  });
  const body = await response.json();

  assert.equal(response.status, 401);
  assert.equal(body.error.code, 'INVALID_CREDENTIALS');
});

test('authenticated routes reject missing, incorrectly signed, and expired JWTs', async () => {
  const wrongSignatureToken = await new SignJWT({ role: 'USER' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject('unknown-user')
    .setIssuer('krikbuzz-live')
    .setAudience('krikbuzz-live-api')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode('x'.repeat(32)));
  const secret = process.env.JWT_SECRET;
  assert.ok(secret);
  const now = Math.floor(Date.now() / 1000);
  const expiredToken = await new SignJWT({ role: 'USER' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject('unknown-user')
    .setIssuer('krikbuzz-live')
    .setAudience('krikbuzz-live-api')
    .setIssuedAt(now - 60)
    .setExpirationTime(now - 1)
    .sign(new TextEncoder().encode(secret));

  const missingToken = await fetch(`${baseUrl}/api/auth/me`);
  const invalidSignature = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${wrongSignatureToken}` },
  });
  const expired = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${expiredToken}` },
  });

  assert.equal(missingToken.status, 401);
  assert.equal(invalidSignature.status, 401);
  assert.equal(expired.status, 401);
});

test('authenticated user endpoint returns the current public user', async () => {
  const account = await createAccount();
  const login = await post('/api/auth/login', {
    email: account.email,
    password: account.password,
  });
  const { data } = await login.json();
  const response = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { authorization: `Bearer ${data.accessToken}` },
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data.user.email, account.email);
  assert.equal('passwordHash' in body.data.user, false);
});

test('match listing returns the persisted demo match and innings', async () => {
  const response = await fetch(`${baseUrl}/api/matches`);
  const body = await response.json();
  const demoMatch = body.data.matches.find((match: { id: string }) => match.id === 'demo');

  assert.equal(response.status, 200);
  assert.ok(demoMatch);
  assert.equal(demoMatch.innings.length, 2);
});

test('match details include persisted innings information', async () => {
  const response = await fetch(`${baseUrl}/api/matches/demo`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data.match.id, 'demo');
  assert.equal(body.data.match.innings.length, 2);
});

test('unknown matches return 404', async () => {
  const response = await fetch(`${baseUrl}/api/matches/unknown-match`);
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'MATCH_NOT_FOUND');
});

test('ball history is ordered and paginated by sequence number', async () => {
  const allBallsResponse = await fetch(`${baseUrl}/api/matches/demo/balls`);
  const allBalls = await allBallsResponse.json();
  const sinceResponse = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
  const sinceBalls = await sinceResponse.json();

  assert.equal(allBallsResponse.status, 200);
  assert.deepEqual(
    allBalls.data.balls.map((ball: { seq: number }) => ball.seq),
    [1, 2],
  );
  assert.deepEqual(
    sinceBalls.data.balls.map((ball: { seq: number }) => ball.seq),
    [2],
  );
});

test('match APIs reject invalid IDs and ball cursors', async () => {
  const invalidId = await fetch(`${baseUrl}/api/matches/invalid%20id`);
  const invalidCursor = await fetch(`${baseUrl}/api/matches/demo/balls?since=-1`);

  assert.equal(invalidId.status, 400);
  assert.equal(invalidCursor.status, 400);
});

async function createAccount() {
  const account = {
    name: 'API Test User',
    email: createEmail(),
    password: 'StrongPassword123!',
  };
  const response = await post('/api/auth/signup', account);
  assert.equal(response.status, 201);
  return account;
}

function createEmail(): string {
  return `test-${randomUUID()}@example.com`;
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
