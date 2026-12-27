import argon2 from 'argon2';
import { Prisma, UserRole } from '@prisma/client';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { createAccessToken } from '../auth/token.js';
import { publicUserSelect } from '../auth/user.js';
import { authenticate } from '../middleware/authentication.js';
import { ApiError } from '../errors.js';
import { prisma } from '../prisma.js';

const signupSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    password: z.string().min(12).max(128),
  })
  .strict();

const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    password: z.string().min(1).max(128),
  })
  .strict();

const loginUserSelect = {
  ...publicUserSelect,
  passwordHash: true,
} satisfies Prisma.UserSelect;

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication attempts. Try again later.',
      },
    });
  },
});

export const authRouter = Router();

authRouter.post('/signup', authRateLimit, async (request, response) => {
  const input = parseBody(signupSchema, request.body);
  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });

  let user;
  try {
    user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
        role: UserRole.USER,
      },
      select: publicUserSelect,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ApiError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
    }
    throw error;
  }

  const accessToken = await createAccessToken(user);
  response.status(201).json({ data: { user, accessToken } });
});

authRouter.post('/login', authRateLimit, async (request, response) => {
  const input = parseBody(loginSchema, request.body);
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: loginUserSelect,
  });

  if (!user || !(await argon2.verify(user.passwordHash, input.password))) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  }

  const publicUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
  const accessToken = await createAccessToken(user);
  response.json({ data: { user: publicUser, accessToken } });
});

authRouter.get('/me', authenticate, (request, response, next) => {
  if (!request.authUser) {
    next(new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.'));
    return;
  }

  response.json({ data: { user: request.authUser } });
});

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Request validation failed.',
      result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return result.data;
}
