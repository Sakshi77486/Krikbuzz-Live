import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

const baseDatabaseUrl = process.env.DATABASE_URL;
const npmCli = process.env.npm_execpath;

if (!baseDatabaseUrl || !npmCli) {
  throw new Error('Run the isolated API tests with `npm test` and configure DATABASE_URL.');
}

const schema = `krikbuzz_test_${process.pid}_${randomBytes(4).toString('hex')}`;
const testDatabaseUrl = new URL(baseDatabaseUrl);
testDatabaseUrl.searchParams.set('schema', schema);

if (!/^krikbuzz_test_\d+_[a-f0-9]+$/.test(schema)) {
  throw new Error('Refusing to use an unexpected test schema name.');
}

const admin = new PrismaClient({ datasources: { db: { url: baseDatabaseUrl } } });
let schemaCreated = false;

try {
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  schemaCreated = true;

  const childEnvironment = {
    ...process.env,
    DATABASE_URL: testDatabaseUrl.toString(),
    JWT_SECRET: randomBytes(48).toString('base64url'),
    NODE_ENV: 'test',
  };

  runNpmScript(npmCli, 'db:deploy', childEnvironment);
  runNpmScript(npmCli, 'db:seed', childEnvironment);
  await createBallHistory(testDatabaseUrl.toString());
  runNpmScript(npmCli, 'test:api', childEnvironment);
} finally {
  if (schemaCreated) {
    await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
  }
  await admin.$disconnect();
}

function runNpmScript(npmCliPath, script, environment) {
  execFileSync(process.execPath, [npmCliPath, 'run', script], {
    cwd: process.cwd(),
    env: environment,
    stdio: 'inherit',
  });
}

async function createBallHistory(databaseUrl) {
  const testDatabase = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

  try {
    const innings = await testDatabase.innings.findUniqueOrThrow({
      where: {
        matchId_inningsNumber: {
          matchId: 'demo',
          inningsNumber: 1,
        },
      },
      select: { id: true },
    });

    for (const [index, ballNumber] of [1, 2].entries()) {
      await testDatabase.ball.create({
        data: {
          matchId: 'demo',
          inningsId: innings.id,
          seq: index + 1,
          overNumber: 0,
          ballNumber,
          batter: 'Test Batter',
          bowler: 'Test Bowler',
        },
      });
    }
  } finally {
    await testDatabase.$disconnect();
  }
}
