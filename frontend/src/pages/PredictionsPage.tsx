import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Target } from 'lucide-react';
import { errorMessage, getMatches } from '../api';
import { PredictionPanel } from '../components/PredictionPanel';
import { useMatchRealtime } from '../use-match-realtime';
import { EmptyState, PageIntro } from './LiveMatchesPage';

export function PredictionsPage() {
  const query = useQuery({ queryKey: ['matches'], queryFn: getMatches });
  const matches = query.data ?? [];
  const [selectedMatchId, setSelectedMatchId] = useState<string>();
  const selectedMatch =
    matches.find((match) => match.id === selectedMatchId) ??
    matches.find((match) => match.status === 'LIVE') ??
    matches[0];
  const liveConnected = useMatchRealtime(selectedMatch?.id ?? 'demo');

  return (
    <div className="mx-auto max-w-6xl">
      <PageIntro
        eyebrow="PLAY THE OVER"
        title="Predictions"
        description="Choose a real match and predict total runs in an upcoming over. Picks lock when its first delivery is recorded."
      />
      {query.isPending ? (
        <div
          className="h-40 animate-pulse border border-line bg-surface"
          aria-label="Loading matches"
        />
      ) : query.isError ? (
        <div className="border border-rose-400/30 bg-rose-950/30 p-5 text-sm text-rose-200">
          {errorMessage(query.error)}
        </div>
      ) : matches.length === 0 ? (
        <EmptyState
          title="No matches to predict"
          message="There are no persisted matches available."
        />
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(250px,0.72fr)_minmax(0,1.28fr)]">
          <section className="border border-line bg-surface">
            <div className="border-b border-line px-5 py-4">
              <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-teal">
                AVAILABLE MATCHES
              </p>
              <h2 className="mt-1 text-base font-bold text-copy">Select a match</h2>
            </div>
            <div className="divide-y divide-line">
              {matches.map((match) => (
                <button
                  aria-pressed={selectedMatch?.id === match.id}
                  className={`flex min-h-20 w-full items-center justify-between gap-3 px-5 py-3 text-left transition hover:bg-card ${
                    selectedMatch?.id === match.id ? 'border-l-2 border-lime bg-card' : ''
                  }`}
                  key={match.id}
                  onClick={() => setSelectedMatchId(match.id)}
                  type="button"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-copy">
                      {match.teamAShortName} <span className="text-muted">v</span>{' '}
                      {match.teamBShortName}
                    </span>
                    <span className="mt-1 block truncate text-xs text-muted">{match.title}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-[9px] font-bold tracking-wider text-muted">
                    {match.status}
                    <ArrowRight size={14} className="text-lime" />
                  </span>
                </button>
              ))}
            </div>
          </section>
          {selectedMatch ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-lime">
                <Target size={15} />
                {selectedMatch.title}
                <span className="ml-2 inline-flex items-center gap-1.5 text-[9px] tracking-wider text-muted">
                  <span
                    aria-hidden="true"
                    className={`size-1.5 rounded-full ${liveConnected && selectedMatch.status === 'LIVE' ? 'bg-teal' : 'bg-muted'}`}
                  />
                  {liveConnected && selectedMatch.status === 'LIVE'
                    ? 'Live feed'
                    : 'Persisted data'}
                </span>
              </div>
              <PredictionPanel match={selectedMatch} />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
