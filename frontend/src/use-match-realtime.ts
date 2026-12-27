import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { useAuthStore } from './auth-store';
import type { BallHistory, LeaderboardEntry, Match } from './api';

export const leaderboardQueryKey = (matchId: string) => ['leaderboard', matchId] as const;
export const ballHistoryQueryKey = (matchId: string) => ['balls', matchId] as const;

export function useMatchRealtime(matchId: string) {
  const token = useAuthStore((state) => state.accessToken);
  const queryClient = useQueryClient();
  const [connectedFor, setConnectedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !matchId) {
      return;
    }

    const connectionKey = `${matchId}:${token}`;
    const socket = io(window.location.origin, {
      auth: { matchId, since: 0, token },
      reconnection: true,
    });
    socket.on('connect', () => setConnectedFor(connectionKey));
    socket.on('disconnect', () => setConnectedFor(null));
    socket.on('connect_error', () => setConnectedFor(null));
    socket.on(
      'ball',
      (event: {
        seq: number;
        innings: number;
        over: number;
        ball: number;
        runs: number;
        batterRuns: number;
        extras: number;
        extraType: string;
        wicket: { type: string } | null;
        commentary: string | null;
        timestamp: string;
      }) => {
        const match = queryClient.getQueryData<Match>(['match', matchId]);
        const innings = match?.innings.find((item) => item.inningsNumber === event.innings);
        if (innings) {
          queryClient.setQueryData<BallHistory>(ballHistoryQueryKey(matchId), (history) => {
            if (!history || history.balls.some((ball) => ball.seq === event.seq)) {
              return history;
            }

            return {
              ...history,
              balls: [
                ...history.balls,
                {
                  inningsId: innings.id,
                  seq: event.seq,
                  overNumber: event.over,
                  ballNumber: event.ball,
                  batter: null,
                  bowler: null,
                  runs: event.runs,
                  batterRuns: event.batterRuns,
                  extras: event.extras,
                  extraType: event.extraType,
                  isWicket: event.wicket !== null,
                  wicketType: event.wicket?.type ?? null,
                  commentary: event.commentary,
                  createdAt: event.timestamp,
                },
              ].sort((left, right) => left.seq - right.seq),
            };
          });
        }
        void queryClient.invalidateQueries({ queryKey: ballHistoryQueryKey(matchId) });
        void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
        void queryClient.invalidateQueries({ queryKey: ['predictions', matchId] });
      },
    );
    socket.on('prediction_result', () => {
      void queryClient.invalidateQueries({ queryKey: ['predictions', matchId] });
      void queryClient.invalidateQueries({ queryKey: leaderboardQueryKey(matchId) });
    });
    socket.on('leaderboard', (event: { entries: LeaderboardEntry[]; matchId: string }) => {
      queryClient.setQueryData(leaderboardQueryKey(matchId), {
        matchId: event.matchId,
        leaderboard: event.entries,
      });
    });
    socket.on('match_lifecycle', (event: { previousMatchId: string; activeMatchId: string }) => {
      void queryClient.invalidateQueries({ queryKey: ['matches'] });
      void queryClient.invalidateQueries({ queryKey: ['match', event.previousMatchId] });
      void queryClient.invalidateQueries({
        queryKey: ballHistoryQueryKey(event.previousMatchId),
      });
      void queryClient.invalidateQueries({
        queryKey: ['predictions', event.previousMatchId],
      });
      void queryClient.invalidateQueries({
        queryKey: leaderboardQueryKey(event.previousMatchId),
      });
      void queryClient.invalidateQueries({ queryKey: ['match', event.activeMatchId] });
    });

    return () => {
      socket.disconnect();
    };
  }, [matchId, queryClient, token]);

  return Boolean(token && connectedFor === `${matchId}:${token}`);
}
