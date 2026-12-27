import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, LoaderCircle, ShieldCheck } from 'lucide-react';
import { authenticate, errorMessage } from '../api';
import { useAuthStore } from '../auth-store';

export function AuthForm({ onAuthenticated }: { onAuthenticated: () => void }) {
  const signIn = useAuthStore((state) => state.signIn);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const mutation = useMutation({
    mutationFn: (input: {
      mode: 'login' | 'signup';
      credentials: { name?: string; email: string; password: string };
    }) => authenticate(input.mode, input.credentials),
    onSuccess: ({ accessToken, user }) => {
      signIn(accessToken, user);
      onAuthenticated();
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    mutation.mutate({
      mode,
      credentials: {
        ...(mode === 'signup' ? { name: String(values.get('name') ?? '') } : {}),
        email: String(values.get('email') ?? ''),
        password: String(values.get('password') ?? ''),
      },
    });
  }

  return (
    <section className="w-full max-w-md border border-line bg-card p-6 sm:p-8">
      <span className="grid size-11 place-items-center border border-teal/30 bg-teal/10 text-teal">
        <ShieldCheck size={21} />
      </span>
      <p className="mt-6 text-xs font-bold uppercase tracking-[0.18em] text-lime">
        KRIKBUZZ LIVE ACCOUNT
      </p>
      <h1 className="mt-2 text-2xl font-bold text-copy">
        {mode === 'login' ? 'Welcome back' : 'Join the match'}
      </h1>
      <p className="mt-2 text-sm leading-6 text-muted">
        {mode === 'login'
          ? 'Sign in to save over predictions and follow live results.'
          : 'Create an account to take part in match predictions.'}
      </p>

      <form className="mt-7 space-y-4" onSubmit={handleSubmit}>
        {mode === 'signup' && (
          <label className="block text-sm font-medium text-copy">
            Name
            <input
              autoComplete="name"
              className="mt-2 min-h-11 w-full border border-line bg-surface px-3 text-sm text-copy placeholder:text-muted focus:border-lime focus:outline-none"
              maxLength={100}
              name="name"
              placeholder="Your name"
              required
            />
          </label>
        )}
        <label className="block text-sm font-medium text-copy">
          Email address
          <input
            autoComplete="email"
            className="mt-2 min-h-11 w-full border border-line bg-surface px-3 text-sm text-copy placeholder:text-muted focus:border-lime focus:outline-none"
            name="email"
            placeholder="you@example.com"
            required
            type="email"
          />
        </label>
        <label className="block text-sm font-medium text-copy">
          Password
          <input
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            className="mt-2 min-h-11 w-full border border-line bg-surface px-3 text-sm text-copy placeholder:text-muted focus:border-lime focus:outline-none"
            minLength={mode === 'signup' ? 12 : 1}
            name="password"
            placeholder={mode === 'signup' ? 'At least 12 characters' : 'Your password'}
            required
            type="password"
          />
        </label>

        {mutation.isError && (
          <p
            aria-live="polite"
            className="border border-rose-400/30 bg-rose-950/40 p-3 text-sm text-rose-200"
          >
            {errorMessage(mutation.error)}
          </p>
        )}

        <button
          className="flex min-h-11 w-full items-center justify-center gap-2 bg-lime px-4 text-sm font-bold text-canvas transition hover:bg-copy disabled:cursor-wait disabled:opacity-60"
          disabled={mutation.isPending}
          type="submit"
        >
          {mutation.isPending ? <LoaderCircle className="animate-spin" size={17} /> : null}
          {mutation.isPending ? 'Please wait' : mode === 'login' ? 'Sign in' : 'Create account'}
          {!mutation.isPending ? <ArrowRight size={16} /> : null}
        </button>
      </form>

      <p className="mt-6 border-t border-line pt-5 text-center text-sm text-muted">
        {mode === 'login' ? 'New to KRIKBUZZ LIVE?' : 'Already have an account?'}{' '}
        <button
          className="font-semibold text-lime underline decoration-lime/40 underline-offset-4 hover:text-copy"
          onClick={() => {
            setMode((current) => (current === 'login' ? 'signup' : 'login'));
            mutation.reset();
          }}
          type="button"
        >
          {mode === 'login' ? 'Create an account' : 'Sign in'}
        </button>
      </p>
    </section>
  );
}
