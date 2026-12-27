import { ExtraType, WicketType } from '@prisma/client';

export interface DeliveryOutcome {
  batterRuns: number;
  extras: number;
  extraType: ExtraType;
  wicketType: WicketType | null;
  commentary: string;
}

export interface BallPosition {
  overNumber: number;
  ballNumber: number;
}

export function generateDelivery(random: () => number = Math.random): DeliveryOutcome {
  const roll = random();
  if (!Number.isFinite(roll) || roll < 0 || roll >= 1) {
    throw new RangeError('Random source must return a value in [0, 1).');
  }

  if (roll < 0.04) {
    return outcome(0, 1, ExtraType.WIDE, null, 'Wide.');
  }
  if (roll < 0.08) {
    return outcome(0, 1, ExtraType.NO_BALL, null, 'No-ball.');
  }
  if (roll < 0.12) {
    return outcome(0, 1, ExtraType.BYE, null, '1 bye.');
  }
  if (roll < 0.16) {
    return outcome(0, 1, ExtraType.LEG_BYE, null, '1 leg-bye.');
  }
  if (roll < 0.38) {
    return outcome(0, 0, ExtraType.NONE, null, 'No run.');
  }
  if (roll < 0.58) {
    return outcome(1, 0, ExtraType.NONE, null, '1 run.');
  }
  if (roll < 0.68) {
    return outcome(2, 0, ExtraType.NONE, null, '2 runs.');
  }
  if (roll < 0.72) {
    return outcome(3, 0, ExtraType.NONE, null, '3 runs.');
  }
  if (roll < 0.87) {
    return outcome(4, 0, ExtraType.NONE, null, 'FOUR!');
  }
  if (roll < 0.94) {
    return outcome(6, 0, ExtraType.NONE, null, 'SIX!');
  }

  return outcome(0, 0, ExtraType.NONE, WicketType.BOWLED, 'Bowled! Wicket.');
}

export function isLegalDelivery(extraType: ExtraType): boolean {
  return (
    extraType !== ExtraType.WIDE &&
    extraType !== ExtraType.NO_BALL &&
    extraType !== ExtraType.NO_BALL_BYE &&
    extraType !== ExtraType.NO_BALL_LEG_BYE
  );
}

export function getBallPosition(legalBalls: number): BallPosition {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new RangeError('Legal balls must be a non-negative integer.');
  }

  return {
    overNumber: Math.floor(legalBalls / 6) + 1,
    ballNumber: (legalBalls % 6) + 1,
  };
}

function outcome(
  batterRuns: number,
  extras: number,
  extraType: ExtraType,
  wicketType: WicketType | null,
  commentary: string,
): DeliveryOutcome {
  return { batterRuns, extras, extraType, wicketType, commentary };
}
