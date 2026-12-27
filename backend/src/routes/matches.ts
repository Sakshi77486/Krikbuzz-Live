import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ApiError } from '../errors.js';
import { prisma } from '../prisma.js';
import { env } from '../env.js';

const matchIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);
const sinceSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(0).max(2147483647));

const inningsSelect = {
  id: true,
  inningsNumber: true,
  battingTeam: true,
  bowlingTeam: true,
  runs: true,
  wickets: true,
  legalBalls: true,
  extras: true,
  status: true,
} satisfies Prisma.InningsSelect;

const matchInclude = {
  innings: {
    orderBy: { inningsNumber: 'asc' },
    select: inningsSelect,
  },
} satisfies Prisma.MatchInclude;

const ballSelect = {
  id: true,
  inningsId: true,
  seq: true,
  overNumber: true,
  ballNumber: true,
  batter: true,
  bowler: true,
  runs: true,
  batterRuns: true,
  extras: true,
  extraType: true,
  isWicket: true,
  wicketType: true,
  commentary: true,
  createdAt: true,
} satisfies Prisma.BallSelect;

export const matchesRouter = Router();

matchesRouter.get('/', async (_request, response) => {
  const matches = await prisma.match.findMany({
    orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'desc' }],
    include: matchInclude,
  });

  response.json({
    data: {
      matches: matches.map((match) => ({
        ...match,
        oversPerInnings: env.SIMULATOR_OVERS_PER_INNINGS,
      })),
    },
  });
});

matchesRouter.get('/:id/balls', async (request, response) => {
  const id = parseMatchId(request.params.id);
  const queryResult = z.object({ since: sinceSchema.optional() }).strict().safeParse(request.query);

  if (!queryResult.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Query validation failed.',
      queryResult.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }

  const since = queryResult.data.since ?? 0;
  const match = await prisma.match.findUnique({
    where: { id },
    select: {
      id: true,
      balls: {
        where: { seq: { gt: since } },
        orderBy: { seq: 'asc' },
        select: ballSelect,
      },
    },
  });

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
  }

  response.json({ data: { matchId: match.id, balls: match.balls } });
});

matchesRouter.get('/:id', async (request, response) => {
  const id = parseMatchId(request.params.id);
  const match = await prisma.match.findUnique({
    where: { id },
    include: matchInclude,
  });

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
  }

  response.json({
    data: {
      match: {
        ...match,
        oversPerInnings: env.SIMULATOR_OVERS_PER_INNINGS,
      },
    },
  });
});

function parseMatchId(value: unknown): string {
  const result = matchIdSchema.safeParse(value);
  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Route parameter validation failed.',
      result.error.issues.map((issue) => ({
        field: 'id',
        message: issue.message,
      })),
    );
  }
  return result.data;
}
