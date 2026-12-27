import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, CalendarClock, Radio } from 'lucide-react';
import { errorMessage, getMatches, type Match } from '../api';

export function LiveMatchesPage() {
  const query = useQuery({
    queryKey: ['matches'],
    queryFn: getMatches,
    refetchInterval: 5000,
  });
  const matches = query.data ?? [];
  const liveMatches = matches.filter((match) => match.status === 'LIVE');
  const upcomingMatches = matches.filter((match) => match.status === 'UPCOMING');
  const completedMatches = matches.filter((match) => match.status === 'COMPLETED');

  return (
    <div className="mx-auto max-w-6xl">
      <PageIntro
        eyebrow="MATCH CENTRE"
        title="Live matches"
        description="Scoreboards and schedules served by the KRIKBUZZ LIVE match API."
      />
      {query.isPending ? (
        <MatchListSkeleton />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} />
      ) : matches.length === 0 ? (
        <EmptyState
          title="No matches available"
          message="There are no match records in the current backend."
        />
      ) : (
        <div className="space-y-9">
          <MatchGroup
            matches={liveMatches}
            title="In progress"
            eyebrow="LIVE NOW"
            emptyMessage="No match is currently marked live."
          />
          <MatchGroup
            matches={upcomingMatches}
            title="Upcoming"
            eyebrow="SCHEDULE"
            emptyMessage="No upcoming match is scheduled."
          />
          {completedMatches.length > 0 && (
            <MatchGroup
              matches={completedMatches}
              title="Completed"
              eyebrow="RESULTS"
              emptyMessage=""
            />
          )}
        </div>
      )}
    </div>
  );
}

export function PageIntro({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <div className="mb-7 border-b border-line pb-6 pt-2">
      <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-teal">{eyebrow}</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-copy sm:text-4xl">{title}</h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">{description}</p>
    </div>
  );
}

export function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="border border-dashed border-line bg-surface px-6 py-12 text-center">
      <p className="font-semibold text-copy">{title}</p>
      <p className="mt-2 text-sm text-muted">{message}</p>
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="border border-rose-400/30 bg-rose-950/30 p-5 text-sm text-rose-200">
      {message}
    </div>
  );
}

function MatchGroup({
  matches,
  title,
  eyebrow,
  emptyMessage,
}: {
  matches: Match[];
  title: string;
  eyebrow: string;
  emptyMessage: string;
}) {
  if (matches.length === 0 && !emptyMessage) {
    return null;
  }

  return (
    <section>
      <div className="mb-3 flex items-end justify-between">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-teal">{eyebrow}</p>
          <h2 className="mt-1 text-lg font-bold text-copy">{title}</h2>
        </div>
        <span className="text-xs tabular-nums text-muted">
          {matches.length} match{matches.length === 1 ? '' : 'es'}
        </span>
      </div>
      {matches.length === 0 ? (
        <div className="border border-line bg-surface px-4 py-5 text-sm text-muted">
          {emptyMessage}
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {matches.map((match) => (
            <Link
              className="group border border-line bg-card p-5 transition-colors hover:border-lime/50"
              key={match.id}
              to={`/matches/${encodeURIComponent(match.id)}`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="truncate text-xs text-muted">{match.title}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold text-copy">
                    <span>{match.teamAShortName}</span>
                    <span className="text-[10px] font-medium text-muted">VS</span>
                    <span>{match.teamBShortName}</span>
                  </div>
                </div>
                <span
                  className={`shrink-0 border px-2 py-1 text-[9px] font-extrabold tracking-widest ${
                    match.status === 'LIVE'
                      ? 'border-rose-400/30 bg-rose-400/10 text-rose-300'
                      : 'border-line text-muted'
                  }`}
                >
                  {match.status}
                </span>
              </div>
              {match.innings.length > 0 && (
                <div className="mt-4 space-y-2 border-t border-line pt-3">
                  {match.innings.map((innings) => (
                    <div className="flex items-center justify-between gap-4" key={innings.id}>
                      <span className="text-xs text-muted">
                        Innings {innings.inningsNumber} ·{' '}
                        {innings.battingTeam === 'TEAM_A'
                          ? match.teamAShortName
                          : match.teamBShortName}
                      </span>
                      <span className="score-numbers text-sm font-bold text-copy">
                        {innings.runs}/{innings.wickets}
                        <span className="ml-2 text-xs font-medium text-muted">
                          {Math.floor(innings.legalBalls / 6)}.{innings.legalBalls % 6}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-4 flex items-center justify-between text-xs text-muted">
                <span className="inline-flex items-center gap-1.5">
                  {match.scheduledAt ? <CalendarClock size={13} /> : <Radio size={13} />}
                  {match.scheduledAt
                    ? new Date(match.scheduledAt).toLocaleString()
                    : 'Schedule unavailable'}
                </span>
                <span className="inline-flex items-center gap-1 text-lime opacity-0 transition group-hover:opacity-100">
                  Open match <ArrowUpRight size={14} />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function MatchListSkeleton() {
  return (
    <div className="grid gap-3 lg:grid-cols-2" aria-label="Loading matches">
      {Array.from({ length: 4 }, (_, index) => (
        <div className="h-44 animate-pulse border border-line bg-surface" key={index} />
      ))}
    </div>
  );
}
