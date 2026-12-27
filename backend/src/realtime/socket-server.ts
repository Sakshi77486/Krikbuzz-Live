import type { Server as HttpServer } from 'node:http';
import { PrismaClient } from '@prisma/client';
import { DefaultEventsMap, Server as SocketIOServer, type Socket } from 'socket.io';
import { z } from 'zod';
import { verifyAccessToken } from '../auth/token.js';
import { env } from '../env.js';
import { prisma } from '../prisma.js';
import { toBallEvent, type BallEvent } from './ball-event.js';
import type { LeaderboardEvent, PredictionResultEvent } from './prediction-event.js';
import type { MatchLifecycleEvent } from '../simulator/demo-lifecycle.js';
import { chatMessageEvents, type ChatMessageEvent } from './chat-event.js';

const MAX_BUFFERED_LIVE_EVENTS = 1000;
const roomForMatch = (matchId: string) => `match:${matchId}`;
const CHAT_ROOM = 'chat:global';

const connectionSchema = z
  .object({
    matchId: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/),
    since: z.coerce.number().int().min(0).max(2147483647).default(0),
    token: z.string().min(1).max(4096),
  })
  .strict();

const chatConnectionSchema = z
  .object({
    channel: z.literal('chat'),
  })
  .strict();

interface ServerToClientEvents {
  ball: (event: BallEvent) => void;
  prediction_result: (event: PredictionResultEvent) => void;
  leaderboard: (event: LeaderboardEvent) => void;
  match_lifecycle: (event: MatchLifecycleEvent) => void;
  chat_message: (message: ChatMessageEvent) => void;
  chat_ready: () => void;
  ready: (payload: { matchId: string; lastSeq: number }) => void;
  socket_error: (payload: { code: string }) => void;
}

interface ReplayState {
  matchId: string;
  lastSeq: number;
  replaying: boolean;
  buffered: BallEvent[];
}

interface SocketData {
  channel?: 'chat' | 'match';
  matchId?: string;
  userId?: string;
  since?: number;
  replayState?: ReplayState;
}

type RealtimeSocket = Socket<DefaultEventsMap, ServerToClientEvents, DefaultEventsMap, SocketData>;
type RealtimeServer = SocketIOServer<
  DefaultEventsMap,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>;

export interface SocketServerOptions {
  prisma?: PrismaClient;
  maxConnections?: number;
  loadReplay?: (matchId: string, since: number) => Promise<BallEvent[]>;
}

export function createSocketServer(httpServer: HttpServer, options: SocketServerOptions = {}) {
  const database = options.prisma ?? prisma;
  const maxConnections = options.maxConnections ?? env.SOCKET_MAX_CONNECTIONS;
  const loadReplay =
    options.loadReplay ?? ((matchId, since) => loadPersistedBallEvents(database, matchId, since));
  const io: RealtimeServer = new SocketIOServer(httpServer, {
    cors: { origin: env.CORS_ORIGIN },
    maxHttpBufferSize: 8 * 1024,
    pingInterval: 25000,
    pingTimeout: 20000,
  });
  const onChatMessage = (message: ChatMessageEvent) => {
    io.to(CHAT_ROOM).emit('chat_message', message);
  };
  chatMessageEvents.on('message', onChatMessage);

  io.use(async (socket, next) => {
    if (io.engine.clientsCount > maxConnections) {
      next(connectionError('CONNECTION_LIMIT'));
      return;
    }

    const chatConnection = chatConnectionSchema.safeParse(socket.handshake.auth);
    if (chatConnection.success) {
      socket.data.channel = 'chat';
      next();
      return;
    }

    const parsed = connectionSchema.safeParse(socket.handshake.auth);
    if (!parsed.success) {
      next(connectionError('INVALID_CONNECTION'));
      return;
    }

    let userId: string | undefined;
    try {
      userId = await verifyAccessToken(parsed.data.token);
    } catch {
      next(connectionError('UNAUTHORIZED'));
      return;
    }

    if (!userId) {
      next(connectionError('UNAUTHORIZED'));
      return;
    }

    try {
      const [user, match] = await Promise.all([
        database.user.findUnique({ where: { id: userId }, select: { id: true } }),
        database.match.findUnique({ where: { id: parsed.data.matchId }, select: { id: true } }),
      ]);

      if (!user) {
        next(connectionError('UNAUTHORIZED'));
        return;
      }
      if (!match) {
        next(connectionError('MATCH_NOT_FOUND'));
        return;
      }

      socket.data.matchId = parsed.data.matchId;
      socket.data.userId = user.id;
      socket.data.since = parsed.data.since;
      socket.data.channel = 'match';
      next();
    } catch (error) {
      console.error('Socket authentication lookup failed', {
        name: error instanceof Error ? error.name : 'UnknownError',
      });
      next(connectionError('AUTHENTICATION_UNAVAILABLE'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.data.channel === 'chat') {
      void joinChatRoom(socket);
      return;
    }

    const matchId = socket.data.matchId;
    const since = socket.data.since;
    if (!matchId || since === undefined) {
      socket.disconnect(true);
      return;
    }

    const replayState: ReplayState = {
      matchId,
      lastSeq: since,
      replaying: true,
      buffered: [],
    };
    socket.data.replayState = replayState;
    void replayMissedBalls(socket, replayState, loadReplay);
  });

  return {
    io,
    broadcastBall(event: BallEvent): void {
      const room = io.sockets.adapter.rooms.get(roomForMatch(event.matchId));
      if (!room) {
        return;
      }

      for (const socketId of room) {
        const socket = io.sockets.sockets.get(socketId);
        const replayState = socket?.data.replayState;
        if (!socket || !replayState || event.seq <= replayState.lastSeq) {
          continue;
        }

        if (replayState.replaying) {
          if (replayState.buffered.length >= MAX_BUFFERED_LIVE_EVENTS) {
            socket.emit('socket_error', { code: 'REPLAY_OVERFLOW' });
            socket.disconnect(true);
            continue;
          }
          replayState.buffered.push(event);
          continue;
        }

        replayState.lastSeq = event.seq;
        socket.emit('ball', event);
      }
    },
    broadcastPredictionResult(event: PredictionResultEvent): void {
      io.to(roomForMatch(event.matchId)).emit('prediction_result', event);
    },
    broadcastLeaderboard(event: LeaderboardEvent): void {
      io.to(roomForMatch(event.matchId)).emit('leaderboard', event);
    },
    broadcastLifecycle(event: MatchLifecycleEvent): void {
      io.to(roomForMatch(event.previousMatchId))
        .to(roomForMatch(event.activeMatchId))
        .emit('match_lifecycle', event);
    },
    dispose(): void {
      chatMessageEvents.off('message', onChatMessage);
    },
  };
}

async function joinChatRoom(socket: RealtimeSocket): Promise<void> {
  try {
    await socket.join(CHAT_ROOM);
    if (socket.connected) {
      socket.emit('chat_ready');
    }
  } catch (error) {
    console.error('Socket chat room join failed', {
      name: error instanceof Error ? error.name : 'UnknownError',
    });
    socket.disconnect(true);
  }
}

async function replayMissedBalls(
  socket: RealtimeSocket,
  replayState: ReplayState,
  loadReplay: (matchId: string, since: number) => Promise<BallEvent[]>,
): Promise<void> {
  try {
    await socket.join(roomForMatch(replayState.matchId));
    const missedBalls = await loadReplay(replayState.matchId, replayState.lastSeq);

    for (const event of missedBalls) {
      sendIfNew(socket, replayState, event);
    }

    replayState.replaying = false;
    replayState.buffered.sort((left, right) => left.seq - right.seq);
    for (const event of replayState.buffered.splice(0)) {
      sendIfNew(socket, replayState, event);
    }

    if (socket.connected) {
      socket.emit('ready', {
        matchId: replayState.matchId,
        lastSeq: replayState.lastSeq,
      });
    }
  } catch (error) {
    console.error('Socket ball replay failed', {
      name: error instanceof Error ? error.name : 'UnknownError',
    });
    replayState.buffered.length = 0;
    socket.emit('socket_error', { code: 'REPLAY_FAILED' });
    socket.disconnect(true);
  }
}

function sendIfNew(socket: RealtimeSocket, replayState: ReplayState, event: BallEvent): void {
  if (!socket.connected || event.seq <= replayState.lastSeq) {
    return;
  }

  replayState.lastSeq = event.seq;
  socket.emit('ball', event);
}

function connectionError(code: string): Error & { data: { code: string } } {
  return Object.assign(new Error('Connection rejected.'), { data: { code } });
}

export async function loadPersistedBallEvents(
  database: PrismaClient,
  matchId: string,
  since: number,
): Promise<BallEvent[]> {
  const balls = await database.ball.findMany({
    where: { matchId, seq: { gt: since } },
    orderBy: { seq: 'asc' },
    include: { innings: { select: { inningsNumber: true } } },
  });

  return balls.map((ball) => toBallEvent(ball, ball.innings.inningsNumber));
}
