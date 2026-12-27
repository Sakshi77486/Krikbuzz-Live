import { PrismaClient, TeamSide } from '@prisma/client';

const prisma = new PrismaClient();

try {
  await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      title: 'KRIKBUZZ LIVE Demo Match',
      teamAName: 'Home Team',
      teamAShortName: 'HOME',
      teamBName: 'Away Team',
      teamBShortName: 'AWAY',
      isDemo: true,
      status: 'UPCOMING',
      innings: {
        create: [
          {
            inningsNumber: 1,
            battingTeam: TeamSide.TEAM_A,
            bowlingTeam: TeamSide.TEAM_B,
          },
          {
            inningsNumber: 2,
            battingTeam: TeamSide.TEAM_B,
            bowlingTeam: TeamSide.TEAM_A,
          },
        ],
      },
    },
  });

  for (const innings of [
    {
      inningsNumber: 1,
      battingTeam: TeamSide.TEAM_A,
      bowlingTeam: TeamSide.TEAM_B,
    },
    {
      inningsNumber: 2,
      battingTeam: TeamSide.TEAM_B,
      bowlingTeam: TeamSide.TEAM_A,
    },
  ]) {
    await prisma.innings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId: 'demo',
          inningsNumber: innings.inningsNumber,
        },
      },
      update: {},
      create: {
        matchId: 'demo',
        ...innings,
      },
    });
  }

  console.log('Demo match and its two innings are ready.');
} finally {
  await prisma.$disconnect();
}
