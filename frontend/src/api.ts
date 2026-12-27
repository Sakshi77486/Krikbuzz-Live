export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'USER' | 'ADMIN';
  createdAt: string;
}

export interface Innings {
  id: string;
  inningsNumber: number;
  battingTeam: 'TEAM_A' | 'TEAM_B';
  bowlingTeam: 'TEAM_A' | 'TEAM_B';
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
}

export interface Match {
  id: string;
  title: string;
  teamAName: string;
  teamAShortName: string;
  teamBName: string;
  teamBShortName: string;
  status: 'LIVE' | 'UPCOMING' | 'COMPLETED';
  isDemo: boolean;
  venue: string | null;
  scheduledAt: string | null;
  oversPerInnings: number;
  innings: Innings[];
}

export interface BallRecord {
  id?: string;
  inningsId: string;
  seq: number;
  overNumber: number;
  ballNumber: number;
  batter: string | null;
  bowler: string | null;
  runs: number;
  batterRuns: number;
  extras: number;
  extraType: string;
  isWicket: boolean;
  wicketType: string | null;
  commentary: string | null;
  createdAt: string;
}

export interface UserPrediction {
  id: string;
  overNumber: number;
  bucket: PredictionBucket;
  points: number | null;
  actualBucket: PredictionBucket | null;
  status: 'OPEN' | 'SETTLED' | 'VOID';
  createdAt: string;
  locked: boolean;
}

export interface PredictionState {
  matchId: string;
  inningsNumber: number;
  inningsStatus: Innings['status'];
  legalBalls: number;
  suggestedOver: number | null;
  predictions: UserPrediction[];
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  points: number;
}

export interface Leaderboard {
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessage {
  id: string;
  text: string;
  createdAt: string;
  user: {
    id: string;
    name: string;
  };
}

export interface MatchAiResponse {
  answer: string;
  match: {
    id: string;
    title: string;
    status: Match['status'];
    teamAName: string;
    teamBName: string;
  };
  generatedAt: string;
}

export interface BallHistory {
  matchId: string;
  balls: BallRecord[];
}

interface ApiEnvelope<T> {
  data: T;
}

interface ApiErrorEnvelope {
  error?: {
    message?: string;
    code?: string;
    details?: Array<{
      field?: string;
      message?: string;
    }>;
  };
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const body = (await response.json()) as ApiEnvelope<T> | ApiErrorEnvelope;

  if (!response.ok) {
    const error = 'error' in body ? body.error : undefined;
    const details = error?.details
      ?.map((item) => `${item.field || 'field'}: ${item.message || 'Invalid value'}`)
      .join('; ');

    throw new ApiRequestError(
      details
        ? `${error?.message ?? 'Request failed'} — ${details}`
        : (error?.message ?? 'The request could not be completed.'),
      response.status,
      error?.code,
    );
  }

  return (body as ApiEnvelope<T>).data;
}

function authorization(token?: string | null): HeadersInit {
  return token ? { authorization: `Bearer ${token}` } : {};
}

export async function getMatch(matchId: string): Promise<Match> {
  const result = await request<{ match: Match }>(`/api/matches/${encodeURIComponent(matchId)}`);
  return result.match;
}

export async function getMatches(): Promise<Match[]> {
  const result = await request<{ matches: Match[] }>('/api/matches');
  return result.matches;
}

export async function getBallHistory(matchId: string): Promise<BallHistory> {
  return request<BallHistory>(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0`);
}

export async function getPredictionState(
  matchId: string,
  inningsNumber: number,
  token: string,
): Promise<PredictionState> {
  return request<PredictionState>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me?inningsNumber=${inningsNumber}`,
    { headers: authorization(token) },
  );
}

export async function submitPrediction(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
  bucket: PredictionBucket,
  token: string,
): Promise<UserPrediction> {
  const result = await request<{ prediction: UserPrediction }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: 'POST',
      headers: authorization(token),
      body: JSON.stringify({ inningsNumber, overNumber, bucket }),
    },
  );
  return result.prediction;
}

export async function getLeaderboard(matchId: string): Promise<Leaderboard> {
  return request<Leaderboard>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
}

export async function getChatMessages(): Promise<ChatMessage[]> {
  const result = await request<{ messages: ChatMessage[] }>('/api/chat/messages');
  return result.messages;
}

export async function sendChatMessage(text: string, token: string): Promise<ChatMessage> {
  const result = await request<{ message: ChatMessage }>('/api/chat/messages', {
    method: 'POST',
    headers: authorization(token),
    body: JSON.stringify({ text }),
  });
  return result.message;
}

export async function askMatchAI(matchId: string, question: string): Promise<MatchAiResponse> {
  return request<MatchAiResponse>('/api/ai/ask', {
    method: 'POST',
    body: JSON.stringify({ matchId, question }),
  });
}

export async function authenticate(
  mode: 'login' | 'signup',
  credentials: { name?: string; email: string; password: string },
): Promise<{ user: User; accessToken: string }> {
  const result = await request<{ user: User; accessToken: string }>(`/api/auth/${mode}`, {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
  return result;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}
