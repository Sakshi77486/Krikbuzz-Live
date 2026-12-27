export type PredictionBucketLabel = '0-5' | '6-10' | '11+';

export interface PredictionResultEvent {
  type: 'prediction_result';
  matchId: string;
  predictionId: string;
  userId: string;
  userName: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucketLabel;
  actualBucket: PredictionBucketLabel;
  points: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  points: number;
}

export interface LeaderboardEvent {
  type: 'leaderboard';
  matchId: string;
  entries: LeaderboardEntry[];
  updatedAt: string;
}
