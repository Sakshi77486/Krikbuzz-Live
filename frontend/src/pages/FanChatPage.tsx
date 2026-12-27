import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Radio, Send } from 'lucide-react';
import { io } from 'socket.io-client';
import { errorMessage, getChatMessages, sendChatMessage, type ChatMessage } from '../api';
import { useAuthStore } from '../auth-store';
import { PageIntro } from './LiveMatchesPage';

const chatQueryKey = ['chat', 'messages'] as const;

export function FanChatPage() {
  const token = useAuthStore((state) => state.accessToken);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [connected, setConnected] = useState(false);
  const messageListRef = useRef<HTMLDivElement>(null);

  const query = useQuery({
    queryKey: chatQueryKey,
    queryFn: async () => {
      const history = await getChatMessages();
      return mergeMessages(queryClient.getQueryData<ChatMessage[]>(chatQueryKey) ?? [], history);
    },
    refetchInterval: 30_000,
  });
  const messages = query.data ?? [];

  useEffect(() => {
    const socket = io(window.location.origin, {
      auth: { channel: 'chat' },
      reconnection: true,
    });

    socket.on('connect', () => {
      setConnected(true);
      void queryClient.invalidateQueries({ queryKey: chatQueryKey });
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));
    socket.on('chat_message', (message: ChatMessage) => {
      queryClient.setQueryData<ChatMessage[]>(chatQueryKey, (current) =>
        mergeMessages(current ?? [], [message]),
      );
    });

    return () => {
      socket.disconnect();
    };
  }, [queryClient]);

  useEffect(() => {
    const list = messageListRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages.length]);

  const sendMutation = useMutation({
    mutationFn: (text: string) => {
      if (!token) {
        throw new Error('Sign in to send a chat message.');
      }
      return sendChatMessage(text, token);
    },
    onSuccess: (message) => {
      queryClient.setQueryData<ChatMessage[]>(chatQueryKey, (current) =>
        mergeMessages(current ?? [], [message]),
      );
      setDraft('');
    },
  });

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (token && text.length > 0 && text.length <= 500 && !sendMutation.isPending) {
      sendMutation.mutate(text);
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageIntro
        eyebrow="FAN CHAT"
        title="Match conversation"
        description="Share the moment with other fans. Messages are published from real signed-in accounts."
      />

      <section className="overflow-hidden border border-line bg-surface">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center border border-teal/30 bg-teal/10 text-teal">
              <MessageCircle size={19} />
            </span>
            <div>
              <h2 className="text-sm font-bold text-copy">KRIKBUZZ fan stand</h2>
              <p className="mt-0.5 text-xs text-muted">Public chat · latest 50 messages</p>
            </div>
          </div>
          <span
            aria-live="polite"
            className="inline-flex items-center gap-2 border border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted"
          >
            <span className={`size-2 rounded-full ${connected ? 'bg-teal' : 'bg-muted'}`} />
            <Radio size={12} className={connected ? 'text-teal' : 'text-muted'} />
            {connected ? 'Live' : 'Reconnecting'}
          </span>
        </header>

        <div
          aria-label="Fan chat messages"
          aria-live="polite"
          className="min-h-72 max-h-[min(60vh,36rem)] space-y-1 overflow-y-auto px-4 py-4 sm:px-6"
          ref={messageListRef}
          role="log"
        >
          {query.isPending ? (
            <div className="space-y-4" aria-label="Loading messages">
              {Array.from({ length: 4 }, (_, index) => (
                <div className="animate-pulse border-b border-line pb-4" key={index}>
                  <div className="h-3 w-28 bg-line" />
                  <div className="mt-3 h-3 w-3/4 bg-line/70" />
                </div>
              ))}
            </div>
          ) : query.isError ? (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border border-rose-400/30 bg-rose-950/30 p-4 text-sm text-rose-200"
              role="alert"
            >
              <span>{errorMessage(query.error)}</span>
              <button
                className="min-h-9 border border-rose-300/40 px-3 text-xs font-bold text-rose-100 hover:bg-rose-300/10"
                onClick={() => void query.refetch()}
                type="button"
              >
                Retry
              </button>
            </div>
          ) : messages.length === 0 ? (
            <div className="grid min-h-60 place-items-center text-center">
              <div>
                <MessageCircle className="mx-auto text-muted" size={25} />
                <p className="mt-3 text-sm font-semibold text-copy">The fan stand is quiet</p>
                <p className="mt-1 text-xs text-muted">Be the first to share a message.</p>
              </div>
            </div>
          ) : (
            <ol className="space-y-1">
              {messages.map((message) => (
                <li className="border-b border-line/70 py-3 last:border-0" key={message.id}>
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-sm font-bold text-copy">{message.user.name}</span>
                    <time
                      className="text-[10px] tabular-nums text-muted"
                      dateTime={message.createdAt}
                    >
                      {formatMessageTime(message.createdAt)}
                    </time>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-copy/90">
                    {message.text}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </div>

        <form className="border-t border-line bg-card/60 p-4 sm:p-5" onSubmit={submitMessage}>
          <label className="sr-only" htmlFor="fan-chat-message">
            Your message
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <textarea
              className="min-h-12 flex-1 resize-y border border-line bg-surface px-3 py-3 text-sm text-copy outline-none placeholder:text-muted focus:border-lime disabled:cursor-not-allowed disabled:opacity-60"
              disabled={!token || sendMutation.isPending}
              id="fan-chat-message"
              maxLength={500}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={
                token ? 'Add your voice to the fan stand…' : 'Sign in to join the conversation'
              }
              rows={2}
              value={draft}
            />
            <button
              className="inline-flex min-h-12 items-center justify-center gap-2 bg-lime px-5 text-sm font-extrabold text-canvas transition hover:bg-copy disabled:cursor-not-allowed disabled:opacity-45"
              disabled={
                !token || !draft.trim() || draft.trim().length > 500 || sendMutation.isPending
              }
              type="submit"
            >
              <Send size={15} />
              {sendMutation.isPending ? 'Sending…' : 'Send'}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] text-muted">{draft.trim().length}/500 characters</span>
            {!token && (
              <p className="text-xs text-muted">
                <Link className="font-bold text-lime hover:text-copy" to="/auth">
                  Sign in
                </Link>{' '}
                to send a message.
              </p>
            )}
          </div>
          {sendMutation.isError && (
            <p className="mt-3 text-sm text-rose-200" role="alert">
              {errorMessage(sendMutation.error)}
            </p>
          )}
        </form>
      </section>
    </div>
  );
}

function mergeMessages(...groups: ChatMessage[][]): ChatMessage[] {
  const messagesById = new Map<string, ChatMessage>();
  for (const message of groups.flat()) {
    messagesById.set(message.id, message);
  }
  return [...messagesById.values()]
    .sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    )
    .slice(-50);
}

function formatMessageTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}
