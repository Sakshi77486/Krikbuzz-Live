import type { Ball, WicketType } from '@prisma/client';

export interface BallEvent {
  type: 'ball';
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  batterRuns: number;
  extras: number;
  extraType: Ball['extraType'];
  wicket: { type: WicketType } | null;
  commentary: string | null;
  timestamp: string;
}

export function toBallEvent(ball: Ball, inningsNumber: number): BallEvent {
  let wicket: BallEvent['wicket'] = null;
  if (ball.isWicket) {
    if (!ball.wicketType) {
      throw new Error('Persisted wicket is missing its wicket type.');
    }
    wicket = { type: ball.wicketType };
  }

  return {
    type: 'ball',
    seq: ball.seq,
    matchId: ball.matchId,
    innings: inningsNumber,
    over: ball.overNumber,
    ball: ball.ballNumber,
    runs: ball.runs,
    batterRuns: ball.batterRuns,
    extras: ball.extras,
    extraType: ball.extraType,
    wicket,
    commentary: ball.commentary,
    timestamp: ball.createdAt.toISOString(),
  };
}
