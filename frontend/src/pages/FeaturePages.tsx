import { Link } from 'react-router-dom';
import { useNavigate } from 'react-router-dom';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bot,
  LoaderCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { askMatchAI, errorMessage, getMatches, type Match } from '../api';
import { useAuthStore } from '../auth-store';
import { AuthForm } from '../components/AuthForm';
import { PageIntro } from './LiveMatchesPage';

interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export function MatchAiPage() {
  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: getMatches,
    refetchInterval: 15_000,
  });
  const matches = matchesQuery.data ?? [];
  const orderedMatches = [...matches].sort(
    (left, right) =>
      Number(right.isDemo && right.status !== 'COMPLETED') -
        Number(left.isDemo && left.status !== 'COMPLETED') ||
      Number(right.isDemo) - Number(left.isDemo),
  );
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const selectedMatch =
    orderedMatches.find((match) => match.id === selectedMatchId) ??
    orderedMatches.find((match) => match.isDemo && match.status !== 'COMPLETED') ??
    orderedMatches[0];
  const currentMatchId = selectedMatch?.id;
  const [conversations, setConversations] = useState<Record<string, AiChatMessage[]>>({});
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [retryRequest, setRetryRequest] = useState<{ matchId: string; question: string } | null>(
    null,
  );
  const inFlight = useRef(false);
  const messageList = useRef<HTMLDivElement>(null);
  const messages = currentMatchId ? (conversations[currentMatchId] ?? []) : [];

  useEffect(() => {
    const element = messageList.current;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  }, [currentMatchId, messages.length, sending]);

  async function sendQuestion(
    input: string,
    isRetry = false,
    matchId = currentMatchId,
  ): Promise<void> {
    const trimmed = input.trim();
    if (!matchId || inFlight.current) {
      return;
    }
    if (trimmed.length < 3 || trimmed.length > 500) {
      setRequestError('Enter a question between 3 and 500 characters.');
      return;
    }

    inFlight.current = true;
    setSending(true);
    setRequestError('');
    setRetryRequest(null);

    if (!isRetry) {
      const userMessage: AiChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      setConversations((current) => ({
        ...current,
        [matchId]: [...(current[matchId] ?? []), userMessage],
      }));
    }

    try {
      const result = await askMatchAI(matchId, trimmed);
      const assistantMessage: AiChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: result.answer,
        createdAt: result.generatedAt,
      };
      setConversations((current) => ({
        ...current,
        [matchId]: [...(current[matchId] ?? []), assistantMessage],
      }));
      setQuestion('');
    } catch (error) {
      setRequestError(errorMessage(error));
      setRetryRequest({ matchId, question: trimmed });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  function submitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendQuestion(question);
  }

  function handleQuestionKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendQuestion(question);
    }
  }

  const retryMatches = matchesQuery.isError && matches.length === 0;

  return (
    <div className="mx-auto max-w-4xl">
      <PageIntro
        eyebrow="ASK MATCH AI"
        title="Cricket, with context"
        description="Ask about persisted match scores and recent deliveries. Answers come from the local Ollama model and are analysis, not certainty about future events."
      />

      {matchesQuery.isPending ? (
        <div
          className="h-20 animate-pulse border border-line bg-surface"
          aria-label="Loading matches"
        />
      ) : retryMatches ? (
        <section className="border border-rose-400/30 bg-rose-950/30 p-5 text-sm text-rose-200">
          <p role="alert">Match data could not be loaded: {errorMessage(matchesQuery.error)}</p>
          <button
            className="mt-3 inline-flex min-h-9 items-center gap-2 border border-rose-300/40 px-3 font-semibold hover:bg-rose-300/10"
            onClick={() => void matchesQuery.refetch()}
            type="button"
          >
            <RefreshCw size={14} /> Retry
          </button>
        </section>
      ) : matches.length === 0 ? (
        <div className="border border-dashed border-line bg-surface px-6 py-12 text-center">
          <Bot className="mx-auto text-muted" size={25} />
          <h2 className="mt-3 font-semibold text-copy">No matches available</h2>
          <p className="mt-2 text-sm text-muted">
            Ask Match AI needs a match from the backend before it can analyse anything.
          </p>
        </div>
      ) : (
        <section className="overflow-hidden border border-line bg-surface">
          {matchesQuery.isError && (
            <p className="border-b border-line bg-card px-4 py-2 text-xs text-muted" role="status">
              Match refresh failed. Showing the last available match list.
            </p>
          )}
          <header className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center border border-teal/30 bg-teal/10 text-teal">
                <Bot size={19} />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-copy">Ask Match AI</h2>
                <p className="mt-0.5 text-xs text-muted">Local model · persisted match data</p>
              </div>
            </div>
            <label className="flex min-w-0 flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-muted sm:w-[min(100%,24rem)]">
              Match to analyse
              <select
                className="min-h-10 w-full border border-line bg-card px-3 text-sm font-medium normal-case tracking-normal text-copy outline-none focus:border-lime disabled:opacity-60"
                disabled={sending}
                onChange={(event) => {
                  setSelectedMatchId(event.target.value);
                  setRequestError('');
                  setRetryRequest(null);
                }}
                style={{ colorScheme: 'dark' }}
                value={selectedMatch?.id ?? ''}
              >
                {orderedMatches.map((match) => (
                  <option className="bg-card text-copy" key={match.id} value={match.id}>
                    {formatMatchOption(match)}
                  </option>
                ))}
              </select>
            </label>
          </header>

          {selectedMatch && (
            <section
              aria-label="Selected match details"
              className={`border-b border-line bg-card/50 px-4 py-4 sm:px-6 ${
                selectedMatch.isDemo ? 'border-lime/30' : ''
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    {selectedMatch.isDemo && (
                      <span className="border border-lime/30 bg-lime/10 px-2 py-1 text-[9px] font-extrabold tracking-widest text-lime">
                        DEMO MATCH
                      </span>
                    )}
                    <span
                      className={`border px-2 py-1 text-[9px] font-extrabold tracking-widest ${matchStatusClass(
                        selectedMatch.status,
                      )}`}
                    >
                      {selectedMatch.status}
                    </span>
                  </div>
                  <h3 className="truncate text-sm font-bold text-copy">{selectedMatch.title}</h3>
                </div>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {selectedMatch.innings.length > 0 ? (
                  selectedMatch.innings.map((innings) => (
                    <div className="border border-line bg-surface/70 px-3 py-3" key={innings.id}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[9px] font-bold uppercase tracking-widest text-muted">
                          Innings {innings.inningsNumber}
                        </p>
                        <p className="text-[9px] font-semibold uppercase tracking-wider text-muted">
                          {innings.status.replaceAll('_', ' ')}
                        </p>
                      </div>
                      <p className="mt-2 truncate text-xs font-semibold text-copy">
                        {teamNameForSide(selectedMatch, innings.battingTeam)}
                      </p>
                      <div className="mt-1 flex items-baseline justify-between gap-3">
                        <p className="text-xl font-extrabold tabular-nums text-copy">
                          {innings.runs}/{innings.wickets}
                        </p>
                        <p className="text-xs text-muted">
                          Overs{' '}
                          <span className="font-bold tabular-nums text-copy">
                            {formatOvers(innings.legalBalls)}
                          </span>
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="border border-dashed border-line px-3 py-4 text-xs text-muted sm:col-span-2">
                    No innings score data is available for this match.
                  </p>
                )}
              </div>
            </section>
          )}

          <div
            aria-label="Ask Match AI conversation"
            aria-live="polite"
            className="thin-scrollbar flex min-h-72 max-h-[min(55vh,38rem)] flex-col gap-4 overflow-y-auto px-4 py-5 sm:px-6"
            ref={messageList}
            role="log"
          >
            {messages.length === 0 && !sending ? (
              <div className="m-auto max-w-xl py-8 text-center">
                <Sparkles className="mx-auto text-lime" size={24} />
                <h3 className="mt-3 text-base font-bold text-copy">
                  Ask about the match, not the unknown
                </h3>
                <p className="mt-2 text-sm leading-6 text-muted">
                  The assistant receives stored innings totals and recent delivery commentary. It
                  will say when details—such as player scorecards—aren’t available.
                </p>
              </div>
            ) : (
              messages.map((message) => (
                <article
                  className={`flex items-start gap-2.5 ${
                    message.role === 'user' ? 'flex-row-reverse' : ''
                  }`}
                  key={message.id}
                >
                  <span
                    className={`grid size-8 shrink-0 place-items-center border ${
                      message.role === 'assistant'
                        ? 'border-teal/30 bg-teal/10 text-teal'
                        : 'border-lime/30 bg-lime/10 text-lime'
                    }`}
                  >
                    {message.role === 'assistant' ? <Bot size={15} /> : <UserRound size={15} />}
                  </span>
                  <div
                    className={`max-w-[88%] border px-3.5 py-3 sm:max-w-[80%] ${
                      message.role === 'assistant'
                        ? 'border-line bg-card'
                        : 'border-lime/20 bg-lime/5'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-4">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
                        {message.role === 'assistant' ? 'Ask Match AI' : 'You'}
                      </p>
                      <time className="text-[10px] text-muted" dateTime={message.createdAt}>
                        {formatAiMessageTime(message.createdAt)}
                      </time>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-copy">
                      {message.content}
                    </p>
                  </div>
                </article>
              ))
            )}
            {sending && (
              <div className="flex items-center gap-2.5 text-sm text-muted" role="status">
                <span className="grid size-8 place-items-center border border-teal/30 bg-teal/10 text-teal">
                  <LoaderCircle className="animate-spin" size={15} />
                </span>
                Analysing persisted match data…
              </div>
            )}
          </div>

          {requestError && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-t border-rose-400/20 bg-rose-950/20 px-4 py-3 text-sm text-rose-200 sm:px-6"
              role="alert"
            >
              <span>{requestError}</span>
              {retryRequest && (
                <button
                  className="inline-flex min-h-9 items-center gap-2 border border-rose-300/40 px-3 text-xs font-bold hover:bg-rose-300/10"
                  disabled={sending}
                  onClick={() =>
                    void sendQuestion(retryRequest.question, true, retryRequest.matchId)
                  }
                  type="button"
                >
                  <RefreshCw size={13} /> Retry
                </button>
              )}
            </div>
          )}

          <div className="border-t border-line bg-card/40 px-4 py-4 sm:px-6">
            {messages.length === 0 && (
              <div className="mb-4 flex flex-wrap gap-2">
                {[
                  'Summarise the current match situation.',
                  'What do the current run rates indicate?',
                  'What happened in the recent deliveries?',
                ].map((suggestion) => (
                  <button
                    className="min-h-9 border border-line px-3 text-left text-xs text-muted transition hover:border-teal/50 hover:text-copy disabled:opacity-50"
                    disabled={sending || !currentMatchId}
                    key={suggestion}
                    onClick={() => void sendQuestion(suggestion)}
                    type="button"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
            <form
              className="flex flex-col gap-2 sm:flex-row sm:items-end"
              onSubmit={submitQuestion}
            >
              <label className="sr-only" htmlFor="match-ai-question">
                Ask a cricket question
              </label>
              <textarea
                className="min-h-12 flex-1 resize-y border border-line bg-surface px-3 py-3 text-sm text-copy outline-none placeholder:text-muted focus:border-lime disabled:cursor-not-allowed disabled:opacity-60"
                disabled={sending || !currentMatchId}
                id="match-ai-question"
                maxLength={500}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={handleQuestionKeyDown}
                placeholder="Ask about the score, innings or recent deliveries…"
                rows={2}
                value={question}
              />
              <button
                className="inline-flex min-h-12 items-center justify-center gap-2 bg-lime px-5 text-sm font-extrabold text-canvas transition hover:bg-copy disabled:cursor-not-allowed disabled:opacity-45"
                disabled={sending || !currentMatchId || question.trim().length < 3}
                type="submit"
              >
                <Send size={15} />
                Ask
              </button>
            </form>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] text-muted">
                Enter to send · Shift+Enter for a new line
              </span>
              <span className="text-[10px] tabular-nums text-muted">
                {question.trim().length}/500
              </span>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function formatAiMessageTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

function formatMatchOption(match: Match): string {
  const scores = match.innings
    .map(
      (innings) =>
        `I${innings.inningsNumber} ${teamNameForSide(match, innings.battingTeam)} ${innings.runs}/${innings.wickets} (${formatOvers(innings.legalBalls)})`,
    )
    .join(' · ');
  const matchType = match.isDemo ? 'DEMO' : 'MATCH';
  const scoreSummary = scores || `${match.teamAName} vs ${match.teamBName}`;
  return `${matchType} · ${match.title} · ${match.status} · ${scoreSummary}`;
}

function teamNameForSide(match: Match, side: 'TEAM_A' | 'TEAM_B'): string {
  return side === 'TEAM_A' ? match.teamAName : match.teamBName;
}

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function matchStatusClass(status: Match['status']): string {
  if (status === 'LIVE') {
    return 'border-rose-400/30 bg-rose-400/10 text-rose-300';
  }
  if (status === 'UPCOMING') {
    return 'border-teal/30 bg-teal/10 text-teal';
  }
  return 'border-line bg-surface text-muted';
}

export function ProfilePage() {
  const user = useAuthStore((state) => state.user);
  const signOut = useAuthStore((state) => state.signOut);

  return (
    <div className="mx-auto max-w-3xl">
      <PageIntro
        eyebrow="ACCOUNT"
        title="Your profile"
        description="Account details returned by the KRIKBUZZ LIVE authentication API."
      />
      {!user ? (
        <div className="border border-line bg-card p-6">
          <p className="font-semibold text-copy">Sign in to view your profile.</p>
          <Link
            className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-lime"
            to="/auth"
          >
            Go to sign in <ArrowRight size={15} />
          </Link>
        </div>
      ) : (
        <section className="border border-line bg-surface">
          <div className="flex items-center gap-4 border-b border-line p-5 sm:p-7">
            <span className="grid size-14 place-items-center border border-teal/30 bg-teal/10 text-teal">
              <UserRound size={25} />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-xl font-bold text-copy">{user.name}</h2>
              <p className="mt-1 text-xs font-bold uppercase tracking-wider text-muted">
                {user.role}
              </p>
            </div>
          </div>
          <dl className="divide-y divide-line px-5 sm:px-7">
            <ProfileField label="Email address" value={user.email} />
            <ProfileField
              label="Account created"
              value={new Date(user.createdAt).toLocaleString()}
            />
            <ProfileField label="User identifier" value={user.id} />
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line p-5 sm:px-7">
            {user.role === 'ADMIN' && (
              <Link className="text-sm font-semibold text-lime hover:text-copy" to="/admin">
                Open admin panel
              </Link>
            )}
            <button
              className="ml-auto min-h-10 border border-line px-4 text-sm font-semibold text-copy transition hover:border-rose-400/60 hover:text-rose-200"
              onClick={signOut}
              type="button"
            >
              Sign out
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

export function AuthPage() {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();

  return (
    <div className="mx-auto grid min-h-[65vh] max-w-5xl items-center gap-8 lg:grid-cols-[1fr_auto]">
      <div className="max-w-xl">
        <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-teal">
          YOUR MATCHDAY STARTS HERE
        </p>
        <h1 className="mt-3 text-4xl font-bold leading-tight tracking-tight text-copy sm:text-5xl">
          Follow every over.
          <span className="block text-lime">Own your predictions.</span>
        </h1>
        <p className="mt-5 max-w-lg text-sm leading-7 text-muted">
          Sign in to submit predictions, follow real-time match events, and see your points on the
          match leaderboard.
        </p>
      </div>
      {user ? (
        <section className="w-full max-w-md border border-line bg-card p-7">
          <p className="text-xs font-bold uppercase tracking-wider text-teal">ALREADY SIGNED IN</p>
          <h2 className="mt-3 text-xl font-bold text-copy">Welcome, {user.name}</h2>
          <Link
            className="mt-5 inline-flex items-center gap-2 bg-lime px-4 py-3 text-sm font-bold text-canvas"
            to="/profile"
          >
            View profile <ArrowRight size={16} />
          </Link>
        </section>
      ) : (
        <AuthForm onAuthenticated={() => navigate('/profile', { replace: true })} />
      )}
    </div>
  );
}

export function AdminPage() {
  const user = useAuthStore((state) => state.user);

  if (user?.role !== 'ADMIN') {
    return (
      <UnavailableFeature
        eyebrow="ADMIN"
        title="Restricted area"
        description="Administrator access is required to view this area."
        icon={<ShieldAlert size={21} />}
        reason={
          user
            ? 'Your account does not have the ADMIN role.'
            : 'Sign in with an administrator account to continue.'
        }
      />
    );
  }

  return (
    <UnavailableFeature
      eyebrow="ADMINISTRATION"
      title="Admin panel"
      description="Management tools for match and platform operations."
      icon={<ShieldAlert size={21} />}
      reason="Your account is an administrator, but the backend currently exposes no administration APIs. No non-functional controls or simulated operational data are shown."
    />
  );
}

function UnavailableFeature({
  eyebrow,
  title,
  description,
  reason,
  icon,
}: {
  eyebrow: string;
  title: string;
  description: string;
  reason: string;
  icon: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-4xl">
      <PageIntro eyebrow={eyebrow} title={title} description={description} />
      <section className="grid gap-5 border border-line bg-surface p-6 sm:grid-cols-[auto_1fr] sm:p-8">
        <span className="grid size-12 place-items-center border border-teal/30 bg-teal/10 text-teal">
          {icon}
        </span>
        <div>
          <p className="inline-flex items-center gap-2 border border-line px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-muted">
            Not connected
          </p>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-muted">{reason}</p>
          <Link
            className="mt-6 inline-flex items-center gap-2 text-sm font-bold text-lime hover:text-copy"
            to="/"
          >
            Return to live match <ArrowRight size={15} />
          </Link>
        </div>
      </section>
    </div>
  );
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr] sm:gap-5">
      <dt className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className="break-all text-sm text-copy">{value}</dd>
    </div>
  );
}
