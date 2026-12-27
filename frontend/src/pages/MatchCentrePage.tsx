import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, MapPin, Radio, RefreshCw } from 'lucide-react';
import {
  errorMessage,
  getBallHistory,
  getMatch,
  type BallRecord,
  type Innings,
  type Match,
} from '../api';
import { PredictionPanel } from '../components/PredictionPanel';
import { useMatchRealtime, ballHistoryQueryKey } from '../use-match-realtime';

interface MatchCentrePageProps {
  matchId: string;
}

export function MatchCentrePage({ matchId }: MatchCentrePageProps) {
  const matchQuery = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => getMatch(matchId),
    refetchInterval: 5000,
  });
  const match = matchQuery.data;
  const liveConnected = useMatchRealtime(matchId);
  const ballsQuery = useQuery({
    queryKey: ballHistoryQueryKey(matchId),
    queryFn: () => getBallHistory(matchId),
    enabled: Boolean(match),
    refetchInterval: match?.status === 'LIVE' ? 5000 : false,
  });

  if (matchQuery.isPending) {
    return <MatchCentreSkeleton />;
  }
  if (matchQuery.isError || !match) {
    return (
      <section className="border border-line bg-card p-8">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-lime">Match centre</p>
        <h1 className="mt-3 text-2xl font-bold text-copy">Match data unavailable</h1>
        <p className="mt-2 text-sm text-muted">{errorMessage(matchQuery.error)}</p>
      </section>
    );
  }

  const activeInnings = findActiveInnings(match.innings);
  const activeBalls = activeInnings
    ? (ballsQuery.data?.balls.filter((ball) => ball.inningsId === activeInnings.id) ?? [])
    : [];
  const liveFeedActive = liveConnected && match.status === 'LIVE';
  const lastBall = activeBalls.at(-1);
  const battingTeam = activeInnings ? getTeam(match, activeInnings.battingTeam) : null;
  const bowlingTeam = activeInnings ? getTeam(match, activeInnings.bowlingTeam) : null;
  const currentRunRate =
    activeInnings && activeInnings.legalBalls > 0
      ? ((activeInnings.runs * 6) / activeInnings.legalBalls).toFixed(2)
      : null;
  const firstInnings = match.innings.find((innings) => innings.inningsNumber === 1);
  const ballsRemaining = activeInnings ? match.oversPerInnings * 6 - activeInnings.legalBalls : 0;
  const runsRequired =
    activeInnings?.inningsNumber === 2 && firstInnings
      ? firstInnings.runs + 1 - activeInnings.runs
      : null;
  const requiredRunRate =
    runsRequired !== null && runsRequired > 0 && ballsRemaining > 0
      ? ((runsRequired * 6) / ballsRemaining).toFixed(2)
      : null;
  const chaseInProgress =
    activeInnings?.inningsNumber === 2 &&
    activeInnings.status === 'IN_PROGRESS' &&
    match.status === 'LIVE';
  const currentStand = runsSinceLastWicket(activeBalls);
  const scoreOvers = activeInnings
    ? `${Math.floor(activeInnings.legalBalls / 6)}.${activeInnings.legalBalls % 6}`
    : null;
  const recentBalls = activeBalls.slice(-6);

  return (
    <div className="space-y-5">
      <section className="overflow-hidden border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3 sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <StatusBadge status={match.status} />
            <p className="truncate text-sm font-semibold text-copy">{match.title}</p>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted">
            {match.venue && (
              <span className="hidden items-center gap-1.5 sm:flex">
                <MapPin size={14} />
                {match.venue}
              </span>
            )}
            <span className="inline-flex items-center gap-2">
              <span
                className={`size-2 rounded-full ${liveFeedActive ? 'bg-teal shadow-[0_0_10px_#18c9a5]' : 'bg-muted'}`}
              />
              {liveFeedActive ? 'LIVE DATA' : 'PERSISTED DATA'}
            </span>
          </div>
        </div>

        <div className="grid items-center gap-7 px-5 py-7 sm:grid-cols-[1fr_auto_1fr] sm:px-10 sm:py-9">
          <TeamBlock
            alignment="left"
            name={match.teamAName}
            shortName={match.teamAShortName}
            scorecardInnings={match.innings.find((item) => item.battingTeam === 'TEAM_A')}
          />
          <div className="order-first flex flex-col items-center sm:order-none">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted">
              {activeInnings ? `INNINGS ${activeInnings.inningsNumber}` : 'MATCH RESULT'}
            </p>
            {activeInnings ? (
              <>
                <p className="score-numbers mt-1 text-5xl font-extrabold text-copy sm:text-6xl">
                  {activeInnings.runs}
                  <span className="px-1 text-3xl font-medium text-muted">/</span>
                  {activeInnings.wickets}
                </p>
                <p className="mt-1 text-sm font-medium text-muted">
                  {scoreOvers} <span className="text-xs">OVERS</span>
                </p>
              </>
            ) : (
              <p className="mt-2 text-lg font-semibold text-copy">
                {match.status === 'COMPLETED' ? 'Completed' : 'Awaiting first ball'}
              </p>
            )}
            {match.status === 'UPCOMING' && match.scheduledAt && (
              <p className="mt-2 text-xs text-muted">
                Scheduled {new Date(match.scheduledAt).toLocaleString()}
              </p>
            )}
          </div>
          <TeamBlock
            alignment="right"
            name={match.teamBName}
            shortName={match.teamBShortName}
            scorecardInnings={match.innings.find((item) => item.battingTeam === 'TEAM_B')}
          />
        </div>

        {activeInnings && battingTeam && bowlingTeam && (
          <div className="grid border-t border-line sm:grid-cols-3">
            <Metric
              label="Batting"
              value={battingTeam.name}
              detail={`${activeInnings.runs}/${activeInnings.wickets} · ${activeInnings.extras} extras`}
            />
            <Metric
              label={match.status === 'COMPLETED' ? 'Final run rate' : 'Current run rate'}
              value={currentRunRate ?? '—'}
              detail={
                activeInnings.legalBalls > 0
                  ? `${activeInnings.legalBalls} legal balls`
                  : 'Awaiting first legal delivery'
              }
            />
            <Metric
              label={
                chaseInProgress
                  ? 'Required run rate'
                  : activeInnings.inningsNumber === 2
                    ? 'Chase status'
                    : 'Bowling'
              }
              value={
                chaseInProgress
                  ? (requiredRunRate ?? '—')
                  : activeInnings.inningsNumber === 2
                    ? match.status === 'COMPLETED'
                      ? 'Completed'
                      : activeInnings.status.replace('_', ' ')
                    : bowlingTeam.name
              }
              detail={
                chaseInProgress && runsRequired !== null
                  ? runsRequired <= 0
                    ? 'Target reached'
                    : ballsRemaining > 0
                      ? `${runsRequired} runs from ${ballsRemaining} balls`
                      : 'No balls remaining'
                  : activeInnings.inningsNumber === 2 && match.status === 'COMPLETED'
                    ? 'The match has ended'
                    : lastBall?.bowler
                      ? `Last bowler recorded: ${lastBall.bowler}`
                      : 'Bowling team from match innings'
              }
            />
          </div>
        )}
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(310px,0.85fr)]">
        <div className="space-y-5">
          <RecentOver
            balls={recentBalls}
            innings={activeInnings}
            isLoading={ballsQuery.isPending}
          />
          <Scorecard innings={match.innings} match={match} />
          <CommentaryTimeline
            balls={ballsQuery.data?.balls ?? []}
            innings={match.innings}
            isError={ballsQuery.isError}
            isLoading={ballsQuery.isPending}
            lastBall={lastBall}
            liveConnected={liveFeedActive}
            onRefresh={() => void ballsQuery.refetch()}
          />
        </div>
        <aside className="space-y-5">
          <PredictionPanel match={match} />
          <section className="border border-line bg-card">
            <SectionHeading eyebrow="IN THE MIDDLE" title="Match situation" />
            {activeInnings ? (
              <div className="space-y-4 px-5 pb-5">
                <SituationRow
                  icon={<Activity size={15} />}
                  label="Current stand"
                  value={`${currentStand} runs`}
                />
                <SituationRow
                  icon={<ArrowUpRight size={15} />}
                  label="Last batter recorded"
                  value={lastBall?.batter ?? 'No delivery recorded'}
                />
                <SituationRow
                  icon={<ArrowDownRight size={15} />}
                  label="Last bowler recorded"
                  value={lastBall?.bowler ?? 'No delivery recorded'}
                />
                <p className="border-t border-line pt-3 text-xs leading-5 text-muted">
                  Stand total is calculated from persisted deliveries since the latest recorded
                  wicket. Individual player scorecards are not available in the current match API.
                </p>
              </div>
            ) : (
              <p className="px-5 pb-5 text-sm text-muted">No active innings data is available.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function TeamBlock({
  name,
  shortName,
  scorecardInnings,
  alignment,
}: {
  name: string;
  shortName: string;
  scorecardInnings?: Innings;
  alignment: 'left' | 'right';
}) {
  return (
    <div
      className={`flex items-center gap-4 ${alignment === 'right' ? 'sm:flex-row-reverse sm:text-right' : ''}`}
    >
      <div className="grid size-12 shrink-0 place-items-center border border-line bg-card text-sm font-black tracking-wide text-lime sm:size-14">
        {shortName.slice(0, 4)}
      </div>
      <div className="min-w-0">
        <p className="truncate text-lg font-bold text-copy sm:text-xl">{name}</p>
        {scorecardInnings ? (
          <p className="mt-1 text-sm text-muted">
            {scorecardInnings.runs}/{scorecardInnings.wickets}
            <span className="ml-2">
              {Math.floor(scorecardInnings.legalBalls / 6)}.{scorecardInnings.legalBalls % 6} ov
            </span>
          </p>
        ) : (
          <p className="mt-1 text-xs text-muted">No innings yet</p>
        )}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: Match['status'] }) {
  const classes =
    status === 'LIVE'
      ? 'border-rose-400/30 bg-rose-400/10 text-rose-300'
      : status === 'UPCOMING'
        ? 'border-teal/30 bg-teal/10 text-teal'
        : 'border-line bg-surface text-muted';

  return (
    <span
      className={`inline-flex items-center gap-2 border px-2 py-1 text-[10px] font-extrabold tracking-[0.14em] ${classes}`}
    >
      {status === 'LIVE' && <Radio size={12} />}
      {status}
    </span>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="border-t border-line px-5 py-4 sm:border-r sm:px-6 sm:last:border-r-0">
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">{label}</p>
      <p className="mt-1 truncate text-sm font-bold text-copy">{value}</p>
      <p className="mt-1 truncate text-xs text-muted">{detail}</p>
    </div>
  );
}

function RecentOver({
  balls,
  innings,
  isLoading,
}: {
  balls: BallRecord[];
  innings?: Innings;
  isLoading: boolean;
}) {
  return (
    <section className="border border-line bg-surface">
      <SectionHeading
        eyebrow="DELIVERY BY DELIVERY"
        title="Recent balls"
        detail={innings ? `Innings ${innings.inningsNumber}` : undefined}
      />
      {isLoading ? (
        <div className="flex gap-2 px-5 pb-5">
          {Array.from({ length: 6 }, (_, index) => (
            <span className="h-10 w-10 animate-pulse bg-card" key={index} />
          ))}
        </div>
      ) : balls.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">No deliveries have been recorded yet.</p>
      ) : (
        <div
          className="flex flex-wrap gap-2 px-5 pb-5"
          aria-label="Most recent persisted deliveries"
        >
          {balls.map((ball) => (
            <span
              className={`grid min-h-10 min-w-10 place-items-center border px-2 text-xs font-bold tabular-nums ${ball.isWicket ? 'border-rose-400/40 bg-rose-400/10 text-rose-300' : ball.batterRuns === 4 || ball.batterRuns === 6 ? 'border-lime/40 bg-lime/10 text-lime' : 'border-line bg-card text-copy'}`}
              key={ball.seq}
              title={`Over ${ball.overNumber - 1}.${ball.ballNumber}`}
            >
              {deliveryBadge(ball)}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function Scorecard({ innings, match }: { innings: Innings[]; match: Match }) {
  return (
    <section className="border border-line bg-surface">
      <SectionHeading eyebrow="INNINGS" title="Scorecard" />
      {innings.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">No innings have been recorded.</p>
      ) : (
        <div className="divide-y divide-line">
          {innings.map((item) => {
            const team = getTeam(match, item.battingTeam);
            return (
              <div
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 px-5 py-4"
                key={item.id}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-copy">
                    {item.inningsNumber}. {team.name}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {item.status.replace('_', ' ')} · {item.extras} extras
                  </p>
                </div>
                <span className="score-numbers text-lg font-bold text-copy">
                  {item.runs}/{item.wickets}
                </span>
                <span className="w-12 text-right text-xs tabular-nums text-muted">
                  {Math.floor(item.legalBalls / 6)}.{item.legalBalls % 6}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div className="grid grid-cols-[1fr_auto_auto] gap-4 border-t border-line px-5 py-2 text-[10px] font-bold uppercase tracking-wider text-muted">
        <span>Batting side</span>
        <span>Score</span>
        <span className="w-12 text-right">Overs</span>
      </div>
    </section>
  );
}

function CommentaryTimeline({
  balls,
  innings,
  isError,
  isLoading,
  lastBall,
  liveConnected,
  onRefresh,
}: {
  balls: BallRecord[];
  innings: Innings[];
  isError: boolean;
  isLoading: boolean;
  lastBall?: BallRecord;
  liveConnected: boolean;
  onRefresh: () => void;
}) {
  const inningsNumberById = new Map(innings.map((item) => [item.id, item.inningsNumber]));
  const timeline = [...balls].reverse().slice(0, 40);

  return (
    <section className="border border-line bg-surface">
      <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-teal">
            BALL-BY-BALL
          </p>
          <h2 className="mt-1 text-base font-bold text-copy">Commentary</h2>
        </div>
        <div className="flex items-center gap-3">
          {liveConnected && lastBall && (
            <span className="hidden items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-teal sm:inline-flex">
              <span className="size-1.5 rounded-full bg-teal" />
              Live feed
            </span>
          )}
          {isError && (
            <button
              aria-label="Retry commentary"
              className="grid size-8 place-items-center border border-line text-muted transition hover:border-lime hover:text-lime"
              onClick={onRefresh}
              type="button"
            >
              <RefreshCw size={14} />
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-4 p-5" aria-label="Loading commentary">
          {Array.from({ length: 4 }, (_, index) => (
            <div className="flex gap-4" key={index}>
              <span className="h-8 w-12 animate-pulse bg-card" />
              <span className="h-8 flex-1 animate-pulse bg-card" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <p className="p-5 text-sm text-rose-200">Commentary could not be loaded. Try again.</p>
      ) : timeline.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm font-semibold text-copy">No commentary yet</p>
          <p className="mt-1 text-xs text-muted">Persisted deliveries will appear here.</p>
        </div>
      ) : (
        <ol className="thin-scrollbar max-h-[520px] divide-y divide-line overflow-y-auto">
          {timeline.map((ball) => (
            <li className="grid grid-cols-[3.5rem_1fr] gap-3 px-5 py-4" key={ball.seq}>
              <div>
                <span className="text-xs font-bold tabular-nums text-muted">
                  {ball.overNumber - 1}.{ball.ballNumber}
                </span>
                <span className="mt-1 block text-[9px] uppercase tracking-wider text-muted">
                  Inn {inningsNumberById.get(ball.inningsId) ?? '—'}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`border px-1.5 py-0.5 text-[10px] font-extrabold ${ball.isWicket ? 'border-rose-400/40 text-rose-300' : ball.batterRuns === 4 || ball.batterRuns === 6 ? 'border-lime/40 text-lime' : 'border-line text-copy'}`}
                  >
                    {deliveryBadge(ball)}
                  </span>
                  {ball.extras > 0 && (
                    <span className="text-[10px] font-semibold uppercase text-teal">
                      {ball.extraType.replaceAll('_', ' ')} · {ball.extras} extra
                      {ball.extras === 1 ? '' : 's'}
                    </span>
                  )}
                  {ball.isWicket && (
                    <span className="text-[10px] font-bold uppercase text-rose-300">
                      Wicket · {ball.wicketType?.replaceAll('_', ' ') ?? 'dismissal'}
                    </span>
                  )}
                </div>
                <p className="mt-2 text-sm leading-5 text-copy">
                  {ball.commentary ?? 'No commentary text was recorded for this delivery.'}
                </p>
                {(ball.batter || ball.bowler) && (
                  <p className="mt-1 text-[10px] text-muted">
                    {ball.batter ? `Batter: ${ball.batter}` : ''}
                    {ball.batter && ball.bowler ? ' · ' : ''}
                    {ball.bowler ? `Bowler: ${ball.bowler}` : ''}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function SectionHeading({
  eyebrow,
  title,
  detail,
}: {
  eyebrow: string;
  title: string;
  detail?: string;
}) {
  return (
    <div className="flex items-end justify-between gap-3 border-b border-line px-5 py-4">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-teal">{eyebrow}</p>
        <h2 className="mt-1 text-base font-bold text-copy">{title}</h2>
      </div>
      {detail && <span className="text-xs text-muted">{detail}</span>}
    </div>
  );
}

function SituationRow({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="flex min-w-0 items-center gap-2 text-muted">
        <span className="text-teal">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <span className="max-w-[55%] truncate text-right font-semibold text-copy">{value}</span>
    </div>
  );
}

function MatchCentreSkeleton() {
  return (
    <div className="space-y-5" aria-label="Loading match centre">
      <div className="h-72 animate-pulse border border-line bg-surface" />
      <div className="grid gap-5 xl:grid-cols-[1.65fr_0.85fr]">
        <div className="space-y-5">
          <div className="h-28 animate-pulse border border-line bg-surface" />
          <div className="h-72 animate-pulse border border-line bg-surface" />
        </div>
        <div className="h-96 animate-pulse border border-line bg-card" />
      </div>
    </div>
  );
}

function findActiveInnings(innings: Innings[]): Innings | undefined {
  return (
    innings.find((item) => item.status === 'IN_PROGRESS') ??
    [...innings].reverse().find((item) => item.status !== 'NOT_STARTED') ??
    innings.find((item) => item.status === 'NOT_STARTED')
  );
}

function getTeam(match: Match, side: Innings['battingTeam']) {
  return side === 'TEAM_A'
    ? { name: match.teamAName, shortName: match.teamAShortName }
    : { name: match.teamBName, shortName: match.teamBShortName };
}

function runsSinceLastWicket(balls: BallRecord[]): number {
  let lastWicket = -1;
  for (let index = 0; index < balls.length; index += 1) {
    if (balls[index].isWicket) {
      lastWicket = index;
    }
  }
  return balls.slice(lastWicket + 1).reduce((total, ball) => total + ball.runs, 0);
}

function deliveryBadge(ball: BallRecord): string {
  if (ball.isWicket) {
    return 'W';
  }
  if (ball.extraType === 'WIDE') {
    return ball.extras > 1 ? `WD+${ball.extras - 1}` : 'WD';
  }
  if (ball.extraType.startsWith('NO_BALL')) {
    return `NB${ball.runs > ball.extras ? `+${ball.runs - ball.extras}` : ''}`;
  }
  if (ball.batterRuns === 4 || ball.batterRuns === 6) {
    return String(ball.batterRuns);
  }
  return ball.runs === 0 ? '·' : String(ball.runs);
}
