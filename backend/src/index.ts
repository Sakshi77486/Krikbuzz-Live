import { createServer } from 'node:http';
import { app } from './app.js';
import { env } from './env.js';
import { prisma } from './prisma.js';
import { createSocketServer } from './realtime/socket-server.js';
import { CricketSimulator } from './simulator/cricket-simulator.js';

const httpServer = createServer(app);
const realtime = createSocketServer(httpServer);
const simulator = new CricketSimulator({
  prisma,
  matchId: 'demo',
  intervalMs: env.SIMULATOR_INTERVAL_MS,
  oversPerInnings: env.SIMULATOR_OVERS_PER_INNINGS,
  continuousDemo: true,
  broadcast: realtime.broadcastBall,
  broadcastPredictionResult: realtime.broadcastPredictionResult,
  broadcastLeaderboard: realtime.broadcastLeaderboard,
  broadcastLifecycle: realtime.broadcastLifecycle,
});

httpServer.listen(env.PORT, () => {
  console.log(`Backend listening on port ${env.PORT}`);
  if (env.SIMULATOR_ENABLED) {
    void simulator.start().catch((error: unknown) => {
      console.error('Demo simulator could not start', {
        name: error instanceof Error ? error.name : 'UnknownError',
      });
    });
  }
});

async function shutdown(): Promise<void> {
  try {
    await simulator.stop();
  } catch (error) {
    console.error('Simulator lease could not be released during shutdown', {
      name: error instanceof Error ? error.name : 'UnknownError',
    });
  }
  realtime.dispose();
  realtime.io.close(() => {
    void prisma.$disconnect();
  });
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
