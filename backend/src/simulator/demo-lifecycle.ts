import { InningsStatus, MatchStatus, Prisma } from '@prisma/client';

export interface MatchLifecycleEvent {
  type: 'match_lifecycle';
  previousMatchId: string;
  activeMatchId: string;
  status: 'LIVE';
  timestamp: string;
}

export async function lockDemoLifecycle(transaction: Prisma.TransactionClient): Promise<void> {
  await transaction.$queryRaw`
    SELECT 1 AS locked
    FROM (SELECT pg_advisory_xact_lock(1718773108, 1296388933)) AS acquired
  `;
}

export async function findOrCreateActiveDemoMatch(
  transaction: Prisma.TransactionClient,
  fallbackMatchId: string,
): Promise<{ match: DemoMatch; lifecycleEvent?: MatchLifecycleEvent }> {
  const active = await transaction.match.findFirst({
    where: { isDemo: true, status: { in: [MatchStatus.LIVE, MatchStatus.UPCOMING] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });
  if (active) {
    return { match: active };
  }

  let previous = await transaction.match.findFirst({
    where: { isDemo: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });
  if (!previous) {
    previous = await transaction.match.findUnique({
      where: { id: fallbackMatchId },
      include: { innings: { orderBy: { inningsNumber: 'asc' } } },
    });
    if (!previous) {
      throw new Error(`Demo match template "${fallbackMatchId}" does not exist.`);
    }
    if (!previous.isDemo) {
      previous = await transaction.match.update({
        where: { id: previous.id },
        data: { isDemo: true },
        include: { innings: { orderBy: { inningsNumber: 'asc' } } },
      });
    }
  }

  if (previous.status !== MatchStatus.COMPLETED) {
    throw new Error(`Demo match "${previous.id}" has no active innings but is not completed.`);
  }

  return createNextDemoMatch(transaction, previous);
}

export async function createNextDemoMatch(
  transaction: Prisma.TransactionClient,
  previous: DemoMatch,
): Promise<{ match: DemoMatch; lifecycleEvent: MatchLifecycleEvent }> {
  const firstInnings = previous.innings.find((innings) => innings.inningsNumber === 1);
  const secondInnings = previous.innings.find((innings) => innings.inningsNumber === 2);
  if (!firstInnings || !secondInnings) {
    throw new Error(`Demo match "${previous.id}" must have two innings to continue its lifecycle.`);
  }

  const match = await transaction.match.create({
    data: {
      title: previous.title,
      teamAName: previous.teamAName,
      teamAShortName: previous.teamAShortName,
      teamBName: previous.teamBName,
      teamBShortName: previous.teamBShortName,
      venue: previous.venue,
      status: MatchStatus.LIVE,
      isDemo: true,
      innings: {
        create: [
          {
            inningsNumber: 1,
            battingTeam: firstInnings.battingTeam,
            bowlingTeam: firstInnings.bowlingTeam,
            status: InningsStatus.IN_PROGRESS,
          },
          {
            inningsNumber: 2,
            battingTeam: secondInnings.battingTeam,
            bowlingTeam: secondInnings.bowlingTeam,
            status: InningsStatus.NOT_STARTED,
          },
        ],
      },
    },
    include: { innings: { orderBy: { inningsNumber: 'asc' } } },
  });

  return {
    match,
    lifecycleEvent: {
      type: 'match_lifecycle',
      previousMatchId: previous.id,
      activeMatchId: match.id,
      status: 'LIVE',
      timestamp: new Date().toISOString(),
    },
  };
}

type DemoMatch = Prisma.MatchGetPayload<{
  include: { innings: { orderBy: { inningsNumber: 'asc' } } };
}>;
