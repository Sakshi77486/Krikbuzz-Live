import assert from 'node:assert/strict';
import { createServer, type Server as HttpServer } from 'node:http';
import { after, before, test } from 'node:test';
import { ChatMessageStatus } from '@prisma/client';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { createAccessToken } from '../src/auth/token.js';
import { app } from '../src/app.js';
import { prisma } from '../src/prisma.js';
import type { ChatMessageEvent } from '../src/realtime/chat-event.js';
import { createSocketServer } from '../src/realtime/socket-server.js';

let httpServer: HttpServer;
let socketServer: ReturnType<typeof createSocketServer>;
let baseUrl: string;
let socketUrl: string;
let user: { id: string; name: string };
let accessToken: string;
const clients = new Set<ClientSocket>();

before(async () => {
  user = await prisma.user.create({
    data: {
      name: 'Chat Test Fan',
      email: `chat-${process.pid}@example.com`,
      passwordHash: 'isolated-test-password-hash',
    },
    select: { id: true, name: true },
  });
  accessToken = await createAccessToken({ id: user.id, role: 'USER' });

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

test('public history returns the newest 50 messages in chronological order', async () => {
  const baseTimestamp = Date.now() - 60_000;
  await prisma.chatMessage.createMany({
    data: Array.from({ length: 52 }, (_, index) => ({
      id: `chat-history-${index.toString().padStart(2, '0')}`,
      userId: user.id,
      text: `History message ${index.toString().padStart(2, '0')}`,
      status: ChatMessageStatus.APPROVED,
      createdAt: new Date(baseTimestamp + index * 1000),
    })),
  });

  const response = await fetch(`${baseUrl}/api/chat/messages`);
  const body = await response.json();
  const messages = body.data.messages as Array<ChatMessageEvent>;

  assert.equal(response.status, 200);
  assert.equal(messages.length, 50);
  assert.equal(messages[0].text, 'History message 02');
  assert.equal(messages.at(-1)?.text, 'History message 51');
  assert.deepEqual(
    messages.map((message) => message.createdAt),
    [...messages.map((message) => message.createdAt)].sort(),
  );
  assert.equal(messages[0].user.id, user.id);
  assert.equal(messages[0].user.name, user.name);
});

test('sending requires authentication and rejects invalid or client-supplied identity', async () => {
  const unauthenticated = await post('/api/chat/messages', { text: 'Hello' });
  const empty = await post('/api/chat/messages', { text: '   ' }, accessToken);
  const tooLong = await post('/api/chat/messages', { text: 'x'.repeat(501) }, accessToken);
  const spoofed = await post(
    '/api/chat/messages',
    { text: 'Hello', userId: 'another-user', userName: 'Another Fan' },
    accessToken,
  );

  assert.equal(unauthenticated.status, 401);
  assert.equal(empty.status, 400);
  assert.equal(tooLong.status, 400);
  assert.equal(spoofed.status, 400);
  assert.equal(
    await prisma.chatMessage.count({
      where: { userId: user.id, text: { in: ['Hello', ''] } },
    }),
    0,
  );
});

test('anonymous chat sockets receive persisted messages but cannot enter match rooms', async () => {
  const anonymousChat = io(socketUrl, {
    transports: ['websocket'],
    reconnection: false,
    auth: { channel: 'chat' },
  });
  clients.add(anonymousChat);
  const chatReady = waitForEvent<void>(anonymousChat, 'chat_ready');
  const chatConnected = waitForEvent<void>(anonymousChat, 'connect');
  await Promise.all([chatReady, chatConnected]);

  const unauthenticatedMatch = io(socketUrl, {
    transports: ['websocket'],
    reconnection: false,
    auth: { matchId: 'demo', since: 0 },
  });
  clients.add(unauthenticatedMatch);
  const denied = waitForEvent<Error>(unauthenticatedMatch, 'connect_error');
  await assert.rejects(Promise.all([waitForEvent<void>(unauthenticatedMatch, 'connect'), denied]));

  const messageEvent = waitForPersistedMessage(anonymousChat);
  const response = await post('/api/chat/messages', { text: '  Ball by ball!  ' }, accessToken);
  const body = await response.json();
  const message = body.data.message as ChatMessageEvent;
  const broadcast = await messageEvent;

  assert.equal(response.status, 201);
  assert.equal(message.text, 'Ball by ball!');
  assert.equal(message.user.id, user.id);
  assert.equal(message.user.name, user.name);
  assert.deepEqual(broadcast, message);

  anonymousChat.disconnect();
  unauthenticatedMatch.disconnect();
  clients.delete(anonymousChat);
  clients.delete(unauthenticatedMatch);
});

test('chat posting is rate limited', async () => {
  let accepted = 0;
  let rateLimited = false;

  for (let index = 0; index < 8; index += 1) {
    const response = await post(
      '/api/chat/messages',
      { text: `Rate limit message ${index}` },
      accessToken,
    );
    if (response.status === 201) {
      accepted += 1;
    } else {
      assert.equal(response.status, 429);
      rateLimited = true;
      break;
    }
  }

  assert.equal(accepted, 6);
  assert.equal(rateLimited, true);
});

function waitForEvent<T>(client: ClientSocket, eventName: string): Promise<T> {
  return new Promise((resolve, reject) => {
    client.once(eventName, resolve as (...args: never[]) => void);
    client.once('connect_error', reject);
  });
}

function waitForPersistedMessage(client: ClientSocket): Promise<ChatMessageEvent> {
  return new Promise((resolve, reject) => {
    client.once('chat_message', (message: ChatMessageEvent) => {
      void prisma.chatMessage
        .findUniqueOrThrow({
          where: { id: message.id },
          select: { userId: true, text: true },
        })
        .then((persisted) => {
          assert.equal(persisted.userId, user.id);
          assert.equal(persisted.text, message.text);
          resolve(message);
        })
        .catch(reject);
    });
    client.once('connect_error', reject);
  });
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
