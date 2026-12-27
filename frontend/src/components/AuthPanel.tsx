import { Link } from 'react-router-dom';
import { LogIn, UserRound } from 'lucide-react';
import { useAuthStore } from '../auth-store';

export function AuthPanel() {
  const user = useAuthStore((state) => state.user);

  return user ? (
    <Link
      className="inline-flex min-h-10 items-center gap-2 rounded-md border border-line px-3 text-sm font-semibold text-copy transition hover:border-lime hover:text-lime"
      to="/profile"
    >
      <UserRound size={16} />
      <span className="max-w-24 truncate">{user.name}</span>
    </Link>
  ) : (
    <Link
      className="inline-flex min-h-10 items-center gap-2 rounded-md bg-lime px-3 text-sm font-bold text-canvas transition hover:bg-copy"
      to="/auth"
    >
      <LogIn size={16} />
      Sign in
    </Link>
  );
}
