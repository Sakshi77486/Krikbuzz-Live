import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import express from 'express';
import { after, before, test } from 'node:test';
import { prisma } from '../src/prisma.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { createAiRouter } from '../src/routes/ai.js';

let server: Server;
let baseUrl: string;
let providerFetch: typeof fetch = async () => {
  throw new Error('Unexpected Ollama request in this test.');
};
let providerCalls = 0;
let liveMatchId: string;
let upcomingMatchId: string;
let firstInningsMatchId: string;

before(async () => {
  const liveMatch = await prisma.match.create({
    data: {
      id: `ai-live-${randomUUID()}`,
      title: 'AI Test Live Match',
      teamAName: 'Test Falcons',
      teamAShortName: 'FAL',
      teamBName: 'Test Strikers',
      teamBShortName: 'STR',
      status: 'LIVE',
      innings: {
        create: [
          {
            inningsNumber: 1,
            battingTeam: 'TEAM_A',
            bowlingTeam: 'TEAM_B',
            runs: 100,
            wickets: 2,
            legalBalls: 120,
            status: 'COMPLETED',
          },
          {
            inningsNumber: 2,
            battingTeam: 'TEAM_B',
            bowlingTeam: 'TEAM_A',
            runs: 50,
            wickets: 1,
            legalBalls: 30,
            status: 'IN_PROGRESS',
          },
        ],
      },
    },
    include: { innings: true },
  });
  liveMatchId = liveMatch.id;
  const secondInnings = liveMatch.innings.find((innings) => innings.inningsNumber === 2);
  assert.ok(secondInnings);
  await prisma.ball.create({
    data: {
      matchId: liveMatch.id,
      inningsId: secondInnings.id,
      seq: 1,
      overNumber: 6,
      ballNumber: 1,
      batter: 'Test Batter',
      bowler: 'Test Bowler',
      runs: 4,
      batterRuns: 4,
      commentary: 'A boundary through cover.',
    },
  });
  const upcomingMatch = await prisma.match.create({
    data: {
      id: `ai-upcoming-${randomUUID()}`,
      title: 'AI Test Upcoming Match',
      teamAName: 'Upcoming Falcons',
      teamAShortName: 'UF',
      teamBName: 'Upcoming Strikers',
      teamBShortName: 'US',
      status: 'UPCOMING',
      innings: {
        create: [
          {
            inningsNumber: 1,
            battingTeam: 'TEAM_A',
            bowlingTeam: 'TEAM_B',
          },
          {
            inningsNumber: 2,
            battingTeam: 'TEAM_B',
            bowlingTeam: 'TEAM_A',
          },
        ],
      },
    },
  });
  upcomingMatchId = upcomingMatch.id;

  const firstInningsMatch = await prisma.match.create({
    data: {
      id: `ai-first-innings-${randomUUID()}`,
      title: 'AI Test First Innings Match',
      teamAName: 'First Innings Falcons',
      teamAShortName: 'FIF',
      teamBName: 'Second Innings Strikers',
      teamBShortName: 'SIS',
      status: 'LIVE',
      innings: {
        create: [
          {
            inningsNumber: 1,
            battingTeam: 'TEAM_A',
            bowlingTeam: 'TEAM_B',
            runs: 75,
            wickets: 2,
            legalBalls: 48,
            status: 'IN_PROGRESS',
          },
          {
            inningsNumber: 2,
            battingTeam: 'TEAM_B',
            bowlingTeam: 'TEAM_A',
          },
        ],
      },
    },
  });
  firstInningsMatchId = firstInningsMatch.id;

  const app = express();
  app.use(express.json());
  app.use(
    '/api/ai',
    createAiRouter({
      database: prisma,
      fetchImpl: (...args) => {
        providerCalls += 1;
        return providerFetch(...args);
      },
      baseUrl: 'http://localhost:11434',
      model: 'qwen2.5:1.5b',
      timeoutMs: 25,
    }),
  );
  app.use(errorHandler);
  server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await prisma.$disconnect();
});

test('AI request validation rejects malformed questions without calling Ollama', async () => {
  const initialCalls = providerCalls;
  const shortQuestion = await post({ matchId: 'demo', question: '  hi  ' });
  const longQuestion = await post({ matchId: 'demo', question: 'x'.repeat(501) });
  const extraField = await post({
    matchId: 'demo',
    question: 'How is the match going?',
    token: 'must-not-be-forwarded',
  });

  assert.equal(shortQuestion.status, 400);
  assert.equal(longQuestion.status, 400);
  assert.equal(extraField.status, 400);
  assert.equal(providerCalls, initialCalls);
});

test('AI endpoint returns 404 for an unknown match without calling Ollama', async () => {
  const initialCalls = providerCalls;
  const response = await post({ matchId: 'unknown-match', question: 'How is the match going?' });
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'MATCH_NOT_FOUND');
  assert.equal(providerCalls, initialCalls);
});

test('unavailable Ollama responses become a clear 503', async () => {
  providerFetch = async () => new Response('provider error', { status: 500 });
  const response = await post({ matchId: liveMatchId, question: 'Summarise this innings.' });
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'AI_PROVIDER_UNAVAILABLE');
  assert.match(body.error.message, /Ollama is running/);
});

test('successful response uses backend match facts and sends no authentication token', async () => {
  let providerUrl = '';
  let providerPayload: {
    model: string;
    stream: boolean;
    messages: Array<{ role: string; content: string }>;
  } | null = null;
  let providerHeaders: HeadersInit | undefined;
  providerFetch = async (input, init) => {
    providerUrl = String(input);
    providerHeaders = init?.headers;
    providerPayload = JSON.parse(String(init?.body));
    return new Response(
      JSON.stringify({ message: { role: 'assistant', content: 'The chase needs 47 runs.' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const response = await post({
    matchId: liveMatchId,
    question: 'How is the chase progressing?',
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data.answer, 'The chase needs 47 runs.');
  assert.equal(body.data.match.id, liveMatchId);
  assert.equal(providerUrl, 'http://localhost:11434/api/chat');
  assert.deepEqual(providerHeaders, { 'content-type': 'application/json' });
  assert.ok(providerPayload);
  assert.equal(providerPayload.model, 'qwen2.5:1.5b');
  assert.equal(providerPayload.stream, false);

  const systemMessage = providerPayload.messages.find((message) => message.role === 'system');
  const userMessage = providerPayload.messages.find((message) => message.role === 'user');
  assert.ok(systemMessage);
  assert.match(systemMessage.content, /untrusted data/);
  assert.ok(userMessage);
  const prompt = JSON.parse(userMessage.content);
  const context = prompt.matchContext;
  assert.equal(context.match.teams[0], 'Test Falcons');
  assert.equal(context.innings[1].runs, 54);
  assert.equal(context.innings[1].legalBalls, 31);
  assert.equal(context.innings[1].overs, '5.1');
  assert.equal(context.innings[1].currentRunRate, 10.45);
  assert.equal(context.target, 101);
  assert.equal(context.runsRequired, 47);
  assert.equal(context.ballsRemaining, 89);
  assert.equal(context.requiredRunRate, 3.17);
  assert.equal(context.phase, 'SECOND_INNINGS');
  assert.equal(context.currentInningsNumber, 2);
  assert.equal(context.currentScore.battingTeam, 'Test Strikers');
  assert.equal(context.currentScore.runs, 54);
  assert.equal(context.currentScore.wickets, 1);
  assert.equal(context.currentScore.overs, '5.1');
  assert.equal(context.currentScore.runRate, 10.45);
  assert.equal(context.lead, null);
  assert.deepEqual(context.trail, { team: 'Test Strikers', runs: 46 });
  assert.equal(context.result, null);
  assert.equal(context.recentBalls[0].commentary, 'A boundary through cover.');
  assert.equal(prompt.question, 'How is the chase progressing?');
});

test('first-innings context describes the innings score without calling it a lead', async () => {
  let promptContext: {
    phase: string;
    currentScore: {
      inningsNumber: number;
      battingTeam: string;
      runs: number;
      wickets: number;
      overs: string;
      runRate: number | null;
    } | null;
    target: number | null;
    runsRequired: number | null;
    ballsRemaining: number | null;
    requiredRunRate: number | null;
    lead: unknown;
    trail: unknown;
  } | null = null;
  let systemInstructions = '';
  providerFetch = async (_input, init) => {
    const payload = JSON.parse(String(init?.body));
    systemInstructions = payload.messages.find((message) => message.role === 'system').content;
    promptContext = JSON.parse(payload.messages[1].content).matchContext;
    return new Response(
      JSON.stringify({ message: { content: 'The first innings is 75/2 after 8 overs.' } }),
      { status: 200 },
    );
  };

  const response = await post({
    matchId: firstInningsMatchId,
    question: 'How is the first innings going?',
  });

  assert.equal(response.status, 200);
  assert.ok(promptContext);
  assert.equal(promptContext.phase, 'FIRST_INNINGS');
  assert.deepEqual(promptContext.currentScore, {
    inningsNumber: 1,
    battingTeam: 'First Innings Falcons',
    runs: 75,
    wickets: 2,
    overs: '8.0',
    legalBalls: 48,
    runRate: 9.38,
    status: 'IN_PROGRESS',
  });
  assert.equal(promptContext.target, null);
  assert.equal(promptContext.runsRequired, null);
  assert.equal(promptContext.ballsRemaining, null);
  assert.equal(promptContext.requiredRunRate, null);
  assert.equal(promptContext.lead, null);
  assert.equal(promptContext.trail, null);
  assert.match(systemInstructions, /never call the first-innings total a lead/i);
});

test('upcoming matches include innings facts without chase-only statistics', async () => {
  let promptContext: {
    match: { status: string };
    target: number | null;
    ballsRemaining: number | null;
    requiredRunRate: number | null;
  } | null = null;
  providerFetch = async (_input, init) => {
    const payload = JSON.parse(String(init?.body));
    promptContext = JSON.parse(payload.messages[1].content).matchContext;
    return new Response(JSON.stringify({ message: { content: 'The match has not started.' } }), {
      status: 200,
    });
  };

  const response = await post({ matchId: upcomingMatchId, question: 'Has this match started?' });

  assert.equal(response.status, 200);
  assert.ok(promptContext);
  assert.equal(promptContext.match.status, 'UPCOMING');
  assert.equal(promptContext.target, null);
  assert.equal(promptContext.ballsRemaining, null);
  assert.equal(promptContext.requiredRunRate, null);
});

test('completed matches do not report remaining balls or a required run rate', async () => {
  await prisma.innings.update({
    where: { matchId_inningsNumber: { matchId: liveMatchId, inningsNumber: 2 } },
    data: { status: 'COMPLETED' },
  });
  await prisma.match.update({
    where: { id: liveMatchId },
    data: { status: 'COMPLETED' },
  });

  let promptContext: {
    match: { status: string };
    ballsRemaining: number | null;
    requiredRunRate: number | null;
    result: {
      type: string;
      winner: string;
      margin: { type: string; value: number };
    } | null;
  } | null = null;
  providerFetch = async (_input, init) => {
    const payload = JSON.parse(String(init?.body));
    promptContext = JSON.parse(payload.messages[1].content).matchContext;
    return new Response(JSON.stringify({ message: { content: 'The match is complete.' } }), {
      status: 200,
    });
  };

  const response = await post({ matchId: liveMatchId, question: 'What was the final state?' });

  assert.equal(response.status, 200);
  assert.ok(promptContext);
  assert.equal(promptContext.match.status, 'COMPLETED');
  assert.equal(promptContext.ballsRemaining, null);
  assert.equal(promptContext.requiredRunRate, null);
  assert.deepEqual(promptContext.result, {
    type: 'WIN',
    winner: 'Test Falcons',
    margin: { type: 'RUNS', value: 46 },
  });
});

test('Ollama timeout returns a clear 503', async () => {
  providerFetch = async (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(new DOMException('Request aborted', 'AbortError'));
        return;
      }
      signal?.addEventListener(
        'abort',
        () => reject(new DOMException('Request aborted', 'AbortError')),
        { once: true },
      );
    });

  const response = await post({ matchId: liveMatchId, question: 'Summarise this innings.' });
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'AI_PROVIDER_TIMEOUT');
  assert.match(body.error.message, /timed out/);
});

async function post(body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/api/ai/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
