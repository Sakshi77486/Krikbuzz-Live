import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  Bot,
  ChevronDown,
  ClipboardList,
  Menu,
  MessageCircle,
  Trophy,
  X,
} from 'lucide-react';
import { useAuthStore } from '../auth-store';
import { AuthPanel } from './AuthPanel';

const navigation = [
  { label: 'Home', to: '/', icon: Activity },
  { label: 'Live Matches', to: '/live', icon: Activity },
  { label: 'Predictions', to: '/predictions', icon: ClipboardList },
  { label: 'Leaderboard', to: '/matches/demo/leaderboard', icon: Trophy },
  { label: 'Fan chat', to: '/chat', icon: MessageCircle },
  { label: 'Ask Match AI', to: '/ask-match-ai', icon: Bot },
];

export function SiteHeader() {
  const user = useAuthStore((state) => state.user);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  function closeMobileMenu() {
    setMobileOpen(false);
  }

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex min-h-[68px] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-7">
        <Link
          aria-label="KRIKBUZZ LIVE home"
          className="flex shrink-0 items-center gap-2.5"
          onClick={closeMobileMenu}
          to="/"
        >
          <span className="grid size-9 place-items-center bg-lime text-canvas">
            <Activity size={19} strokeWidth={2.5} />
          </span>
          <span className="leading-tight">
            <span className="block text-[11px] font-black tracking-[0.17em] text-copy">
              KRIKBUZZ
            </span>
            <span className="block text-[9px] font-extrabold tracking-[0.3em] text-lime">LIVE</span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="hidden items-center gap-0.5 xl:flex">
          {navigation.map((item) => (
            <NavLink
              className={({ isActive }) =>
                `inline-flex min-h-10 items-center gap-2 border-b-2 px-3 text-xs font-semibold transition ${
                  isActive || (item.to === '/' && location.pathname === '/matches/demo')
                    ? 'border-lime text-copy'
                    : 'border-transparent text-muted hover:text-copy'
                }`
              }
              end={item.to === '/'}
              key={item.to}
              to={item.to}
            >
              <item.icon size={14} />
              {item.label}
            </NavLink>
          ))}
          {user?.role === 'ADMIN' && (
            <NavLink
              className={({ isActive }) =>
                `border-b-2 px-3 py-3 text-xs font-semibold ${
                  isActive ? 'border-lime text-copy' : 'border-transparent text-muted'
                }`
              }
              to="/admin"
            >
              Admin
            </NavLink>
          )}
        </nav>

        <div className="ml-auto hidden shrink-0 items-center gap-3 xl:flex">
          <span className="h-6 w-px bg-line" />
          <AuthPanel />
        </div>

        <div className="ml-auto flex items-center gap-2 xl:hidden">
          <AuthPanel />
          <button
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="grid size-10 place-items-center border border-line text-copy hover:border-lime hover:text-lime"
            onClick={() => setMobileOpen((open) => !open)}
            type="button"
          >
            {mobileOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="border-t border-line bg-surface px-4 py-2 xl:hidden"
        >
          {navigation.map((item) => (
            <NavLink
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 border-b border-line/70 px-2 text-sm font-medium ${
                  isActive ? 'text-lime' : 'text-muted hover:text-copy'
                }`
              }
              end={item.to === '/'}
              key={item.to}
              onClick={closeMobileMenu}
              to={item.to}
            >
              <item.icon size={16} />
              {item.label}
              <ChevronDown className="ml-auto -rotate-90 opacity-40" size={14} />
            </NavLink>
          ))}
          {user?.role === 'ADMIN' && (
            <NavLink
              className={({ isActive }) =>
                `flex min-h-11 items-center border-b border-line/70 px-2 text-sm ${
                  isActive ? 'text-lime' : 'text-muted'
                }`
              }
              onClick={closeMobileMenu}
              to="/admin"
            >
              Admin panel
            </NavLink>
          )}
        </nav>
      )}
    </header>
  );
}
