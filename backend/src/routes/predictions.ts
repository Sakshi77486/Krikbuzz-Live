import { InningsStatus, MatchStatus, Prisma, PredictionStatus } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authentication.js';
import { ApiError } from '../errors.js';
import { env } from '../env.js';
import { prisma } from '../prisma.js';
import {
  getLeaderboard,
  toPredictionBucket,
  toPredictionBucketLabel,
} from '../predictions/scoring.js';

const matchIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);
const inningsNumberSchema = z.coerce.number().int().min(1).max(2);
const predictionBodySchema = z
  .object({
    inningsNumber: z.number().int().min(1).max(2),
    overNumber: z.number().int().min(1).max(50),
    bucket: z.enum(['0-5', '6-10', '11+']),
  })
  .strict();

export const predictionsRouter = Router();

predictionsRouter.post('/:id/predictions', authenticate, async (request, response) => {
  const matchId = parseMatchId(request.params.id);
  const input = parseBody(predictionBodySchema, request.body);
  const user = request.authUser;
  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.');
  }

  try {
    const prediction = await prisma.$transaction(async (transaction) => {
      const lockedMatch = await transaction.$queryRaw<Array<{ id: string; status: MatchStatus }>>`
        SELECT "id", "status" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE
      `;

      if (lockedMatch.length === 0) {
        throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
      }
      if (lockedMatch[0].status === MatchStatus.COMPLETED) {
        throw new ApiError(409, 'MATCH_COMPLETED', 'Predictions are closed for this match.');
      }

      const innings = await transaction.innings.findUnique({
        where: {
          matchId_inningsNumber: { matchId, inningsNumber: input.inningsNumber },
        },
        select: { id: true, status: true, legalBalls: true },
      });

      if (!innings) {
        throw new ApiError(404, 'INNINGS_NOT_FOUND', 'Innings was not found for this match.');
      }
      if (innings.status === InningsStatus.COMPLETED) {
        throw new ApiError(409, 'INNINGS_COMPLETED', 'Predictions are closed for this innings.');
      }

      if (input.overNumber > env.SIMULATOR_OVERS_PER_INNINGS) {
        throw new ApiError(
          409,
          'PREDICTION_OVER_UNAVAILABLE',
          'Only an upcoming over within the innings limit can be predicted.',
        );
      }

      const candidateOver = Math.floor(innings.legalBalls / 6) + 1;
      const startedCandidate = await transaction.ball.findFirst({
        where: { matchId, inningsId: innings.id, overNumber: candidateOver },
        select: { id: true },
      });
      const suggestedOver = startedCandidate ? candidateOver + 1 : candidateOver;
      if (input.overNumber !== suggestedOver) {
        const isLockedOver = startedCandidate && input.overNumber === candidateOver;
        throw new ApiError(
          409,
          isLockedOver ? 'PREDICTION_LOCKED' : 'PREDICTION_OVER_UNAVAILABLE',
          isLockedOver
            ? 'Predictions lock when the over begins.'
            : 'Only the next unstarted over is available for predictions.',
        );
      }

      return transaction.prediction.create({
        data: {
          userId: user.id,
          matchId,
          inningsId: innings.id,
          overNumber: input.overNumber,
          bucket: toPredictionBucket(input.bucket),
        },
        select: {
          id: true,
          matchId: true,
          inningsId: true,
          overNumber: true,
          bucket: true,
          points: true,
          actualBucket: true,
          status: true,
          createdAt: true,
        },
      });
    });

    response.status(201).json({
      data: {
        prediction: {
          ...prediction,
          bucket: toPredictionBucketLabel(prediction.bucket),
          actualBucket: prediction.actualBucket
            ? toPredictionBucketLabel(prediction.actualBucket)
            : null,
          status: prediction.status,
          inningsNumber: input.inningsNumber,
          locked: prediction.status !== PredictionStatus.OPEN,
        },
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ApiError(
        409,
        'PREDICTION_ALREADY_EXISTS',
        'A prediction already exists for this innings and over.',
      );
    }
    throw error;
  }
});

predictionsRouter.get('/:id/predictions/me', authenticate, async (request, response) => {
  const matchId = parseMatchId(request.params.id);
  const query = z.object({ inningsNumber: inningsNumberSchema }).strict().safeParse(request.query);

  if (!query.success) {
    throw validationError(query.error);
  }

  const user = request.authUser;
  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.');
  }

  const [match, innings] = await Promise.all([
    prisma.match.findUnique({ where: { id: matchId }, select: { id: true, status: true } }),
    prisma.innings.findUnique({
      where: {
        matchId_inningsNumber: { matchId, inningsNumber: query.data.inningsNumber },
      },
      select: { id: true, inningsNumber: true, status: true, legalBalls: true },
    }),
  ]);

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
  }
  if (!innings) {
    throw new ApiError(404, 'INNINGS_NOT_FOUND', 'Innings was not found for this match.');
  }

  const predictions = await prisma.prediction.findMany({
    where: { matchId, inningsId: innings.id, userId: user.id },
    orderBy: { overNumber: 'asc' },
  });
  const overNumbers = [...new Set(predictions.map((prediction) => prediction.overNumber))];
  const startedOvers =
    overNumbers.length === 0
      ? []
      : await prisma.ball.findMany({
          where: { matchId, inningsId: innings.id, overNumber: { in: overNumbers } },
          select: { overNumber: true },
          distinct: ['overNumber'],
        });
  const startedOverSet = new Set(startedOvers.map((ball) => ball.overNumber));

  const candidateOver = Math.floor(innings.legalBalls / 6) + 1;
  const candidateStarted = await prisma.ball.findFirst({
    where: { matchId, inningsId: innings.id, overNumber: candidateOver },
    select: { id: true },
  });
  const nextOver = candidateStarted ? candidateOver + 1 : candidateOver;
  const suggestedOver =
    match.status === MatchStatus.COMPLETED ||
    innings.status === InningsStatus.COMPLETED ||
    nextOver > env.SIMULATOR_OVERS_PER_INNINGS
      ? null
      : nextOver;

  response.json({
    data: {
      matchId,
      inningsNumber: innings.inningsNumber,
      inningsStatus: innings.status,
      legalBalls: innings.legalBalls,
      suggestedOver,
      predictions: predictions.map((prediction) => ({
        id: prediction.id,
        overNumber: prediction.overNumber,
        bucket: toPredictionBucketLabel(prediction.bucket),
        points: prediction.points,
        actualBucket: prediction.actualBucket
          ? toPredictionBucketLabel(prediction.actualBucket)
          : null,
        status:
          prediction.points !== null
            ? PredictionStatus.SETTLED
            : prediction.status === PredictionStatus.VOID ||
                match.status === MatchStatus.COMPLETED ||
                innings.status === InningsStatus.COMPLETED
              ? PredictionStatus.VOID
              : PredictionStatus.OPEN,
        createdAt: prediction.createdAt,
        locked:
          prediction.status !== PredictionStatus.OPEN ||
          prediction.points !== null ||
          startedOverSet.has(prediction.overNumber) ||
          innings.status === InningsStatus.COMPLETED,
      })),
    },
  });
});

predictionsRouter.get('/:id/leaderboard', async (request, response) => {
  const matchId = parseMatchId(request.params.id);
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
  }

  const leaderboard = await getLeaderboard(prisma, matchId);
  response.json({ data: { matchId, leaderboard } });
});

function parseMatchId(value: unknown): string {
  const result = matchIdSchema.safeParse(value);
  if (!result.success) {
    throw validationError(result.error, 'id');
  }
  return result.data;
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw validationError(result.error);
  }
  return result.data;
}

function validationError(error: z.ZodError, defaultField?: string): ApiError {
  return new ApiError(
    400,
    'VALIDATION_ERROR',
    'Request validation failed.',
    error.issues.map((issue) => ({
      field: issue.path.join('.') || defaultField || '',
      message: issue.message,
    })),
  );
}
