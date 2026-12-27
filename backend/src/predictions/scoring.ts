import { PredictionBucket, PredictionStatus, Prisma } from '@prisma/client';
import type { LeaderboardEntry } from '../realtime/prediction-event.js';

export type PredictionBucketLabel = '0-5' | '6-10' | '11+';

const prismaBucketByLabel: Record<PredictionBucketLabel, PredictionBucket> = {
  '0-5': PredictionBucket.ZERO_TO_FIVE,
  '6-10': PredictionBucket.SIX_TO_TEN,
  '11+': PredictionBucket.ELEVEN_PLUS,
};

const labelByPrismaBucket: Record<PredictionBucket, PredictionBucketLabel> = {
  ZERO_TO_FIVE: '0-5',
  SIX_TO_TEN: '6-10',
  ELEVEN_PLUS: '11+',
};

export function toPredictionBucket(value: PredictionBucketLabel): PredictionBucket {
  return prismaBucketByLabel[value];
}

export function toPredictionBucketLabel(value: PredictionBucket): PredictionBucketLabel {
  return labelByPrismaBucket[value];
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) {
    return PredictionBucket.ZERO_TO_FIVE;
  }
  if (runs <= 10) {
    return PredictionBucket.SIX_TO_TEN;
  }
  return PredictionBucket.ELEVEN_PLUS;
}

export function pointsForPrediction(predicted: PredictionBucket, actual: PredictionBucket): number {
  if (predicted === actual) {
    return 10;
  }

  const bucketOrder: PredictionBucket[] = [
    PredictionBucket.ZERO_TO_FIVE,
    PredictionBucket.SIX_TO_TEN,
    PredictionBucket.ELEVEN_PLUS,
  ];
  const distance = Math.abs(bucketOrder.indexOf(predicted) - bucketOrder.indexOf(actual));
  return distance === 1 ? 3 : 0;
}

export async function settlePredictionsForOver(
  transaction: Prisma.TransactionClient,
  matchId: string,
  inningsId: string,
  inningsNumber: number,
  overNumber: number,
) {
  const predictions = await transaction.prediction.findMany({
    where: {
      matchId,
      inningsId,
      overNumber,
      status: PredictionStatus.OPEN,
      points: null,
      actualBucket: null,
    },
    include: { user: { select: { name: true } } },
  });

  if (predictions.length === 0) {
    return [];
  }

  const totals = await transaction.ball.aggregate({
    where: { matchId, inningsId, overNumber },
    _sum: { runs: true },
  });
  const actualBucket = bucketForRuns(totals._sum.runs ?? 0);
  const results = [];

  for (const prediction of predictions) {
    const points = pointsForPrediction(prediction.bucket, actualBucket);
    const updated = await transaction.prediction.updateMany({
      where: { id: prediction.id, points: null, actualBucket: null },
      data: { actualBucket, points, status: PredictionStatus.SETTLED },
    });

    if (updated.count === 1) {
      results.push({
        type: 'prediction_result' as const,
        matchId,
        predictionId: prediction.id,
        userId: prediction.userId,
        userName: prediction.user.name,
        inningsNumber,
        overNumber,
        bucket: toPredictionBucketLabel(prediction.bucket),
        actualBucket: toPredictionBucketLabel(actualBucket),
        points,
      });
    }
  }

  return results;
}

export async function voidUnsettledPredictionsForInnings(
  transaction: Prisma.TransactionClient,
  matchId: string,
  inningsId: string,
): Promise<void> {
  await transaction.prediction.updateMany({
    where: {
      matchId,
      inningsId,
      status: PredictionStatus.OPEN,
      points: null,
      actualBucket: null,
    },
    data: { status: PredictionStatus.VOID },
  });
}

type LeaderboardDatabase = Pick<Prisma.TransactionClient, 'prediction' | 'user'>;

export async function getLeaderboard(
  database: LeaderboardDatabase,
  matchId: string,
): Promise<LeaderboardEntry[]> {
  const totals = await database.prediction.groupBy({
    by: ['userId'],
    where: { matchId, points: { not: null } },
    _sum: { points: true },
  });

  if (totals.length === 0) {
    return [];
  }

  const users = await database.user.findMany({
    where: { id: { in: totals.map((item) => item.userId) } },
    select: { id: true, name: true },
  });
  const namesById = new Map(users.map((user) => [user.id, user.name]));
  const ordered = totals
    .map((item) => ({
      userId: item.userId,
      userName: namesById.get(item.userId) ?? '',
      points: item._sum.points ?? 0,
    }))
    .sort(
      (left, right) =>
        right.points - left.points ||
        left.userName.localeCompare(right.userName) ||
        left.userId.localeCompare(right.userId),
    );

  return ordered.map((entry, index) => ({ ...entry, rank: index + 1 }));
}
