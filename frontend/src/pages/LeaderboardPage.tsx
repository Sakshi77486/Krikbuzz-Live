import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Award, Trophy } from 'lucide-react';
import { errorMessage, getLeaderboard } from '../api';
import { useAuthStore } from '../auth-store';
import { useMatchRealtime, leaderboardQueryKey } from '../use-match-realtime';
import { EmptyState, PageIntro } from './LiveMatchesPage';

export function LeaderboardPage() {
  const { matchId = 'demo' } = useParams();
  const connected = useMatchRealtime(matchId);
  const signedIn = useAuthStore((state) => Boolean(state.accessToken));
  const query = useQuery({
    queryKey: leaderboardQueryKey(matchId),
    queryFn: () => getLeaderboard(matchId),
  });

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageIntro
          eyebrow="MATCH RACE"
          title="Leaderboard"
          description="Standings are calculated from scored predictions stored for this match."
        />
        <span className="mb-6 inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-muted">
          <span className={`size-2 rounded-full ${connected ? 'bg-teal' : 'bg-muted'}`} />
          {connected ? 'Live updates' : signedIn ? 'Connecting' : 'Sign in for live updates'}
        </span>
      </div>

      <section className="border border-line bg-surface">
        <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_5rem] gap-3 border-b border-line px-4 py-3 text-[9px] font-bold uppercase tracking-[0.16em] text-muted sm:grid-cols-[4.5rem_minmax(0,1fr)_8rem] sm:px-6">
          <span>Rank</span>
          <span>Player</span>
          <span className="text-right">Points</span>
        </div>
        {query.isPending ? (
          <div className="space-y-px" aria-label="Loading leaderboard">
            {Array.from({ length: 5 }, (_, index) => (
              <div className="h-[68px] animate-pulse border-b border-line bg-card/60" key={index} />
            ))}
          </div>
        ) : query.isError ? (
          <p className="p-5 text-sm text-rose-200">{errorMessage(query.error)}</p>
        ) : query.data.leaderboard.length === 0 ? (
          <EmptyState
            title="No scored predictions yet"
            message="Rankings appear after a predicted over has a persisted result."
          />
        ) : (
          <ol>
            {query.data.leaderboard.map((entry) => (
              <li
                className="grid min-h-[68px] grid-cols-[3.5rem_minmax(0,1fr)_5rem] items-center gap-3 border-b border-line px-4 last:border-0 sm:grid-cols-[4.5rem_minmax(0,1fr)_8rem] sm:px-6"
                key={entry.userId}
              >
                <span
                  className={`grid size-8 place-items-center text-xs font-extrabold ${
                    entry.rank === 1
                      ? 'bg-lime text-canvas'
                      : entry.rank <= 3
                        ? 'border border-teal/30 text-teal'
                        : 'text-muted'
                  }`}
                >
                  {entry.rank === 1 ? <Trophy size={15} /> : entry.rank}
                </span>
                <span className="flex min-w-0 items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center border border-line bg-card text-xs font-bold text-copy">
                    {entry.userName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="truncate text-sm font-semibold text-copy">{entry.userName}</span>
                </span>
                <span className="inline-flex items-center justify-end gap-1.5 text-right">
                  <Award className="hidden text-lime sm:block" size={14} />
                  <span className="score-numbers text-lg font-extrabold text-lime">
                    {entry.points}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <p className="mt-3 text-xs text-muted">
        Correct call: 10 pts <span className="px-2 text-line">/</span> Adjacent: 3 pts
        <span className="px-2 text-line">/</span> Other: 0 pts
      </p>
    </div>
  );
}
