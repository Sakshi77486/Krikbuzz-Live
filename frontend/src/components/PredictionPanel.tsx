import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, LockKeyhole, Radio, Target } from 'lucide-react';
import {
  errorMessage,
  getPredictionState,
  submitPrediction,
  type Match,
  type PredictionBucket,
} from '../api';
import { useAuthStore } from '../auth-store';
import { leaderboardQueryKey } from '../use-match-realtime';

const buckets: PredictionBucket[] = ['0-5', '6-10', '11+'];

interface PredictionPanelProps {
  match: Match;
}

export function PredictionPanel({ match }: PredictionPanelProps) {
  const token = useAuthStore((state) => state.accessToken);
  const queryClient = useQueryClient();
  const activeInnings =
    match.innings.find((innings) => innings.status === 'IN_PROGRESS') ??
    match.innings.find((innings) => innings.status === 'NOT_STARTED') ??
    match.innings[0];
  const [selectedInnings, setSelectedInnings] = useState<number | undefined>();
  const inningsNumber = selectedInnings ?? activeInnings?.inningsNumber ?? 1;
  const stateQuery = useQuery({
    queryKey: ['predictions', match.id, inningsNumber],
    queryFn: () => getPredictionState(match.id, inningsNumber, token!),
    enabled: Boolean(token),
  });
  const mutation = useMutation({
    mutationFn: (bucket: PredictionBucket) => {
      const overNumber = stateQuery.data?.suggestedOver;
      if (!token || overNumber === null || overNumber === undefined) {
        throw new Error('There is no open over for predictions.');
      }
      return submitPrediction(match.id, inningsNumber, overNumber, bucket, token);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['predictions', match.id, inningsNumber],
      });
      void queryClient.invalidateQueries({ queryKey: leaderboardQueryKey(match.id) });
    },
  });

  const currentOver = stateQuery.data?.suggestedOver ?? null;
  const selectedPrediction = stateQuery.data?.predictions.find(
    (prediction) => prediction.overNumber === currentOver,
  );
  const canPredict =
    Boolean(token) &&
    currentOver !== null &&
    match.status !== 'COMPLETED' &&
    stateQuery.data?.inningsStatus !== 'COMPLETED' &&
    !selectedPrediction &&
    !mutation.isPending;

  return (
    <section className="border border-line bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <p className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.18em] text-teal">
            <Target size={14} />
            Prediction
          </p>
          <h2 className="mt-1 text-base font-bold text-copy">Call the over</h2>
        </div>
        <span className="inline-flex items-center gap-1.5 border border-line px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-muted">
          <Radio className="text-teal" size={12} />
          {match.status === 'LIVE' ? 'Live match data' : match.status}
        </span>
      </div>

      <div className="p-5">
        <label className="block text-[10px] font-bold uppercase tracking-wider text-muted">
          Innings
          <select
            className="mt-2 min-h-10 w-full border border-line bg-surface px-3 text-sm font-medium text-copy outline-none focus:border-lime"
            onChange={(event) => setSelectedInnings(Number(event.target.value))}
            value={inningsNumber}
          >
            {match.innings.map((innings) => (
              <option key={innings.id} value={innings.inningsNumber}>
                Innings {innings.inningsNumber} · {innings.battingTeam.replace('_', ' ')}
              </option>
            ))}
          </select>
        </label>

        {token && stateQuery.isPending && (
          <p className="mt-4 animate-pulse text-sm text-muted">Loading your prediction state…</p>
        )}
        {token && stateQuery.isError && (
          <p
            aria-live="polite"
            className="mt-4 border border-rose-400/30 bg-rose-950/40 p-3 text-sm text-rose-200"
          >
            {errorMessage(stateQuery.error)}
          </p>
        )}

        {currentOver !== null && (
          <div className="mt-4 flex items-center gap-2 border border-lime/20 bg-lime/5 px-3 py-2.5 text-xs text-copy">
            <LockKeyhole size={14} className="shrink-0 text-lime" />
            Over {currentOver} · locks at its first delivery
          </div>
        )}

        {!token ? (
          <p className="mt-4 border border-line bg-surface p-3 text-xs leading-5 text-muted">
            Sign in to predict total over runs: <span className="font-bold text-lime">0-5</span>,{' '}
            <span className="font-bold text-lime">6-10</span>, or{' '}
            <span className="font-bold text-lime">11+</span>.
          </p>
        ) : currentOver !== null && !selectedPrediction ? (
          <div className="mt-4 grid grid-cols-3 gap-2">
            {buckets.map((bucket) => (
              <button
                className="min-h-[76px] border border-line bg-surface px-2 py-3 text-left transition-colors hover:border-lime hover:bg-lime/5 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!canPredict || stateQuery.isError}
                key={bucket}
                onClick={() => mutation.mutate(bucket)}
                type="button"
              >
                <span className="block text-lg font-extrabold text-copy">{bucket}</span>
                <span className="mt-1 block text-[9px] uppercase tracking-wider text-muted">
                  runs
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {mutation.isError && (
          <p aria-live="polite" className="mt-3 text-sm text-rose-200">
            {errorMessage(mutation.error)}
          </p>
        )}
        {stateQuery.data?.suggestedOver === null && (
          <p className="mt-4 border border-line bg-surface p-3 text-sm text-muted">
            This innings is complete. No further predictions can be placed.
          </p>
        )}

        {token && !stateQuery.isPending && stateQuery.data?.predictions.length === 0 && (
          <p className="mt-4 text-xs text-muted">You have no predictions for this innings yet.</p>
        )}
        {token && (stateQuery.data?.predictions.length ?? 0) > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-muted">
              Your predictions
            </h3>
            <ul className="mt-2 divide-y divide-line">
              {stateQuery.data?.predictions.map((prediction) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                  key={prediction.id}
                >
                  <span className="text-xs text-copy">
                    Over {prediction.overNumber}
                    <span className="ml-2 font-bold text-lime">{prediction.bucket}</span>
                  </span>
                  {prediction.status === 'VOID' ? (
                    <span className="text-xs font-semibold text-muted">
                      Voided · over not played
                    </span>
                  ) : prediction.points !== null ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-copy">
                      <Check size={13} className="text-teal" />
                      Actual {prediction.actualBucket} · {prediction.points} pts
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                      {prediction.locked ? 'Locked · awaiting result' : 'Open'}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
