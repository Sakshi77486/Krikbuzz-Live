import { ChatMessageStatus } from '@prisma/client';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { ApiError } from '../errors.js';
import { authenticate } from '../middleware/authentication.js';
import { prisma } from '../prisma.js';
import { publishChatMessage } from '../realtime/chat-event.js';

const messageBodySchema = z
  .object({
    text: z.string().trim().min(1).max(500),
  })
  .strict();

const messageRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many chat messages. Try again in a minute.',
      },
    });
  },
});

const publicMessageSelect = {
  id: true,
  text: true,
  createdAt: true,
  user: { select: { id: true, name: true } },
} as const;

export const chatRouter = Router();

chatRouter.get('/messages', async (_request, response) => {
  const latestMessages = await prisma.chatMessage.findMany({
    where: { status: ChatMessageStatus.APPROVED },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
    select: publicMessageSelect,
  });

  response.json({ data: { messages: latestMessages.reverse() } });
});

chatRouter.post('/messages', authenticate, messageRateLimit, async (request, response) => {
  const input = messageBodySchema.safeParse(request.body);
  if (!input.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Request validation failed.',
      input.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }

  const user = request.authUser;
  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.');
  }

  const persisted = await prisma.chatMessage.create({
    data: {
      userId: user.id,
      text: input.data.text,
      status: ChatMessageStatus.APPROVED,
    },
    select: publicMessageSelect,
  });
  const message = {
    ...persisted,
    createdAt: persisted.createdAt.toISOString(),
  };

  publishChatMessage(message);
  response.status(201).json({ data: { message } });
});
