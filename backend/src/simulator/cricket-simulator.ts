import { randomUUID } from 'node:crypto';
import { InningsStatus, MatchStatus, Prisma, PrismaClient } from '@prisma/client';
import { generateDelivery, getBallPosition } from './delivery-engine.js';
import {
  createNextDemoMatch,
  findOrCreateActiveDemoMatch,
  lockDemoLifecycle,
  type MatchLifecycleEvent,
} from './demo-lifecycle.js';
import { toBallEvent, type BallEvent } from '../realtime/ball-event.js';
import type { LeaderboardEvent, PredictionResultEvent } from '../realtime/prediction-event.js';
import {
  getLeaderboard,
  settlePredictionsForOver,
  voidUnsettledPredictionsForInnings,
} from '../predictions/scoring.js';

const matchWithInnings = {
  innings: {
    orderBy: { inningsNumber: 'asc' },
  },
} satisfies Prisma.MatchInclude;

type MatchState = Prisma.MatchGetPayload<{ include: typeof matchWithInnings }>;

export interface CricketSimulatorOptions {
  prisma: PrismaClient;
  matchId: string;
  intervalMs: number;
  oversPerInnings: number;
  random?: () => number;
  continuousDemo?: boolean;
  broadcast: (event: BallEvent) => void | Promise<void>;
  broadcastPredictionResult?: (event: PredictionResultEvent) => void | Promise<void>;
  broadcastLeaderboard?: (event: LeaderboardEvent) => void | Promise<void>;
  broadcastLifecycle?: (event: MatchLifecycleEvent) => void | Promise<void>;
}

interface PersistedTick {
  ball: BallEvent | null;
  predictionResults: PredictionResultEvent[];
  lifecycleEvent?: MatchLifecycleEvent;
  activeMatchId: string;
}

interface FinishedInnings {
  ready: boolean;
  nextMatchId?: string;
  lifecycleEvent?: MatchLifecycleEvent;
}

export class CricketSimulator {
  private static loopOwner: CricketSimulator | undefined;

  private readonly random: () => number;
  private readonly ownerId = randomUUID();
  private currentMatchId: string;
  private running = false;
  private tickInProgress = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: CricketSimulatorOptions) {
    if (
      !Number.isInteger(options.intervalMs) ||
      options.intervalMs < 250 ||
      options.intervalMs > 3000
    ) {
      throw new RangeError('Simulator interval must be between 250 and 3000 milliseconds.');
    }
    if (!Number.isInteger(options.oversPerInnings) || options.oversPerInnings < 1) {
      throw new RangeError('Overs per innings must be a positive integer.');
    }
    this.random = options.random ?? Math.random;
    this.currentMatchId = options.matchId;
  }

  get isRunning(): boolean {
    return this.running;
  }

  async initialize(): Promise<boolean> {
    const initialized = await this.options.prisma.$transaction(async (transaction) => {
      let matchId = this.currentMatchId;
      let lifecycleEvent: MatchLifecycleEvent | undefined;

      if (this.options.continuousDemo) {
        if (!(await this.claimDemoLease(transaction))) {
          return { ready: false, matchId, lifecycleEvent };
        }
        await lockDemoLifecycle(transaction);
        const demo = await findOrCreateActiveDemoMatch(transaction, this.options.matchId);
        matchId = demo.match.id;
        lifecycleEvent = demo.lifecycleEvent;
      }

      if (!(await this.lockMatch(transaction, matchId))) {
        return { ready: false, matchId, lifecycleEvent };
      }

      let match = await transaction.match.findUnique({
        where: { id: matchId },
        include: matchWithInnings,
      });
      if (!match || match.status === MatchStatus.COMPLETED) {
        return { ready: false, matchId, lifecycleEvent };
      }
      if (match.innings.length === 0) {
        throw new Error('Simulator match has no innings.');
      }
      if (match.status === MatchStatus.UPCOMING) {
        match = await transaction.match.update({
          where: { id: match.id },
          data: { status: MatchStatus.LIVE },
          include: matchWithInnings,
        });
      }

      let activeInnings = match.innings.find(
        (innings) => innings.status === InningsStatus.IN_PROGRESS,
      );
      if (!activeInnings) {
        const nextInnings = match.innings.find(
          (innings) => innings.status === InningsStatus.NOT_STARTED,
        );
        if (!nextInnings) {
          await transaction.match.update({
            where: { id: match.id },
            data: { status: MatchStatus.COMPLETED },
          });
          for (const innings of match.innings) {
            await voidUnsettledPredictionsForInnings(transaction, match.id, innings.id);
          }
          if (!this.options.continuousDemo) {
            return { ready: false, matchId, lifecycleEvent };
          }
          const next = await createNextDemoMatch(transaction, match);
          return {
            ready: true,
            matchId: next.match.id,
            lifecycleEvent: next.lifecycleEvent,
          };
        }
        await transaction.innings.update({
          where: { id: nextInnings.id },
          data: { status: InningsStatus.IN_PROGRESS },
        });
        activeInnings = nextInnings;
      }

      if (this.isInningsComplete(activeInnings, match.innings)) {
        const finished = await this.finishInnings(transaction, match, activeInnings);
        if (finished.nextMatchId) {
          matchId = finished.nextMatchId;
          lifecycleEvent = finished.lifecycleEvent;
        }
        return { ready: finished.ready, matchId, lifecycleEvent };
      }

      return { ready: true, matchId, lifecycleEvent };
    });

    this.currentMatchId = initialized.matchId;
    if (initialized.lifecycleEvent) {
      await this.options.broadcastLifecycle?.(initialized.lifecycleEvent);
    }
    return initialized.ready;
  }

  async start(): Promise<boolean> {
    if (this.running || (CricketSimulator.loopOwner && CricketSimulator.loopOwner !== this)) {
      return false;
    }

    this.running = true;
    CricketSimulator.loopOwner = this;
    try {
      const initialized = await this.initialize();
      if (!initialized && !this.options.continuousDemo) {
        await this.stop();
        return false;
      }
      if (!this.running) {
        return false;
      }
      this.scheduleNextTick();
      return true;
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (CricketSimulator.loopOwner === this) {
      CricketSimulator.loopOwner = undefined;
    }
    if (this.options.continuousDemo) {
      await this.options.prisma.simulatorLease.updateMany({
        where: { id: 'demo', ownerId: this.ownerId },
        data: { expiresAt: new Date() },
      });
    }
  }

  async tick(): Promise<BallEvent | null> {
    if (this.tickInProgress) {
      return null;
    }

    this.tickInProgress = true;
    try {
      const result = await this.persistDelivery();
      if (!result) {
        return null;
      }
      this.currentMatchId = result.activeMatchId;

      if (result.ball) {
        await this.options.broadcast(result.ball);
      }
      for (const predictionResult of result.predictionResults) {
        await this.options.broadcastPredictionResult?.(predictionResult);
      }
      if (result.ball && result.predictionResults.length > 0 && this.options.broadcastLeaderboard) {
        const leaderboard: LeaderboardEvent = {
          type: 'leaderboard',
          matchId: result.ball.matchId,
          entries: await getLeaderboard(this.options.prisma, result.ball.matchId),
          updatedAt: new Date().toISOString(),
        };
        await this.options.broadcastLeaderboard(leaderboard);
      }
      if (result.lifecycleEvent) {
        await this.options.broadcastLifecycle?.(result.lifecycleEvent);
      }
      return result.ball;
    } finally {
      this.tickInProgress = false;
    }
  }

  private scheduleNextTick(): void {
    if (!this.running) {
      return;
    }

    this.timer = setTimeout(async () => {
      this.timer = undefined;
      try {
        if (this.running) {
          await this.tick();
        }
      } catch (error) {
        console.error('Simulator tick failed', {
          name: error instanceof Error ? error.name : 'UnknownError',
        });
      } finally {
        this.scheduleNextTick();
      }
    }, this.options.intervalMs);
    this.timer.unref();
  }

  private async persistDelivery(): Promise<PersistedTick | null> {
    return this.options.prisma.$transaction(async (transaction) => {
      let matchId = this.currentMatchId;
      let lifecycleEvent: MatchLifecycleEvent | undefined;

      if (this.options.continuousDemo) {
        if (!(await this.claimDemoLease(transaction))) {
          return null;
        }
        await lockDemoLifecycle(transaction);
        const demo = await findOrCreateActiveDemoMatch(transaction, this.options.matchId);
        matchId = demo.match.id;
        lifecycleEvent = demo.lifecycleEvent;
      }

      if (!(await this.lockMatch(transaction, matchId))) {
        return null;
      }

      let match = await transaction.match.findUnique({
        where: { id: matchId },
        include: matchWithInnings,
      });
      if (!match || match.status === MatchStatus.COMPLETED) {
        return null;
      }
      if (match.innings.length === 0) {
        throw new Error('Simulator match has no innings.');
      }
      if (match.status === MatchStatus.UPCOMING) {
        match = await transaction.match.update({
          where: { id: match.id },
          data: { status: MatchStatus.LIVE },
          include: matchWithInnings,
        });
      }

      let activeInnings = match.innings.find(
        (innings) => innings.status === InningsStatus.IN_PROGRESS,
      );
      if (!activeInnings) {
        const nextInnings = match.innings.find(
          (innings) => innings.status === InningsStatus.NOT_STARTED,
        );
        if (!nextInnings) {
          await transaction.match.update({
            where: { id: match.id },
            data: { status: MatchStatus.COMPLETED },
          });
          for (const innings of match.innings) {
            await voidUnsettledPredictionsForInnings(transaction, match.id, innings.id);
          }
          if (!this.options.continuousDemo) {
            return null;
          }
          const next = await createNextDemoMatch(transaction, match);
          return {
            ball: null,
            predictionResults: [],
            lifecycleEvent: next.lifecycleEvent,
            activeMatchId: next.match.id,
          };
        }
        activeInnings = await transaction.innings.update({
          where: { id: nextInnings.id },
          data: { status: InningsStatus.IN_PROGRESS },
        });
      }

      if (this.isInningsComplete(activeInnings, match.innings)) {
        const finished = await this.finishInnings(transaction, match, activeInnings);
        if (finished.nextMatchId) {
          matchId = finished.nextMatchId;
          lifecycleEvent = finished.lifecycleEvent;
        }
        return {
          ball: null,
          predictionResults: [],
          lifecycleEvent,
          activeMatchId: matchId,
        };
      }

      const latestBall = await transaction.ball.aggregate({
        where: { matchId: match.id },
        _max: { seq: true },
      });
      const seq = (latestBall._max.seq ?? 0) + 1;
      if (seq > 2147483647) {
        throw new Error('Match ball sequence has reached the PostgreSQL integer limit.');
      }

      const outcome = generateDelivery(this.random);
      const position = getBallPosition(activeInnings.legalBalls);
      const batter = `Batter ${activeInnings.wickets + 1}`;
      const bowler = `Bowler ${(Math.floor(activeInnings.legalBalls / 6) % 5) + 1}`;
      const ball = await transaction.ball.create({
        data: {
          matchId: match.id,
          inningsId: activeInnings.id,
          seq,
          overNumber: position.overNumber,
          ballNumber: position.ballNumber,
          batter,
          bowler,
          runs: outcome.batterRuns + outcome.extras,
          batterRuns: outcome.batterRuns,
          extras: outcome.extras,
          extraType: outcome.extraType,
          isWicket: outcome.wicketType !== null,
          wicketType: outcome.wicketType,
          commentary: `${batter}: ${outcome.commentary}`,
        },
      });

      const updatedInnings = await transaction.innings.findUniqueOrThrow({
        where: { id: activeInnings.id },
      });
      const inningsComplete = this.isInningsComplete(updatedInnings, match.innings);
      if (inningsComplete) {
        const finished = await this.finishInnings(transaction, match, updatedInnings);
        if (finished.nextMatchId) {
          matchId = finished.nextMatchId;
          lifecycleEvent = finished.lifecycleEvent;
        }
      }

      const overComplete = updatedInnings.legalBalls > 0 && updatedInnings.legalBalls % 6 === 0;
      const predictionResults =
        overComplete || inningsComplete
          ? await settlePredictionsForOver(
              transaction,
              match.id,
              activeInnings.id,
              activeInnings.inningsNumber,
              position.overNumber,
            )
          : [];

      if (inningsComplete) {
        await voidUnsettledPredictionsForInnings(transaction, match.id, activeInnings.id);
      }

      return {
        ball: toBallEvent(ball, activeInnings.inningsNumber),
        predictionResults,
        lifecycleEvent,
        activeMatchId: matchId,
      };
    });
  }

  private async claimDemoLease(transaction: Prisma.TransactionClient): Promise<boolean> {
    const rows = await transaction.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "SimulatorLease" ("id", "ownerId", "expiresAt")
      VALUES ('demo', ${this.ownerId}, NOW() + INTERVAL '15 seconds')
      ON CONFLICT ("id") DO UPDATE
      SET "ownerId" = EXCLUDED."ownerId", "expiresAt" = EXCLUDED."expiresAt"
      WHERE "SimulatorLease"."ownerId" = EXCLUDED."ownerId"
        OR "SimulatorLease"."expiresAt" <= NOW()
      RETURNING "id"
    `;
    return rows.length === 1;
  }

  private async lockMatch(
    transaction: Prisma.TransactionClient,
    matchId: string,
  ): Promise<boolean> {
    const rows = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE
    `;
    return rows.length > 0;
  }

  private isInningsComplete(
    innings: { inningsNumber: number; legalBalls: number; wickets: number; runs: number },
    allInnings: Array<{ inningsNumber: number; runs: number }>,
  ): boolean {
    const maxLegalBalls = this.options.oversPerInnings * 6;
    const firstInnings = allInnings.find((item) => item.inningsNumber === 1);
    const chaseComplete =
      innings.inningsNumber === 2 && firstInnings !== undefined && innings.runs > firstInnings.runs;

    return innings.legalBalls >= maxLegalBalls || innings.wickets >= 10 || chaseComplete;
  }

  private async finishInnings(
    transaction: Prisma.TransactionClient,
    match: MatchState,
    innings: { id: string; inningsNumber: number },
  ): Promise<FinishedInnings> {
    await transaction.innings.update({
      where: { id: innings.id },
      data: { status: InningsStatus.COMPLETED },
    });

    if (innings.inningsNumber === 1) {
      const secondInnings = match.innings.find((item) => item.inningsNumber === 2);
      if (secondInnings && secondInnings.status !== InningsStatus.COMPLETED) {
        await transaction.innings.update({
          where: { id: secondInnings.id },
          data: { status: InningsStatus.IN_PROGRESS },
        });
        return { ready: true };
      }
    }

    await transaction.match.update({
      where: { id: match.id },
      data: { status: MatchStatus.COMPLETED },
    });
    if (!this.options.continuousDemo) {
      return { ready: false };
    }
    const next = await createNextDemoMatch(transaction, match);
    return {
      ready: true,
      nextMatchId: next.match.id,
      lifecycleEvent: next.lifecycleEvent,
    };
  }
}
