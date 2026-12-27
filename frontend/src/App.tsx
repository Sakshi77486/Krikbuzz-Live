import { Link, Outlet, Route, Routes, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { SiteHeader } from './components/SiteHeader';
import { AdminPage, AuthPage, MatchAiPage, ProfilePage } from './pages/FeaturePages';
import { FanChatPage } from './pages/FanChatPage';
import { LeaderboardPage } from './pages/LeaderboardPage';
import { LiveMatchesPage } from './pages/LiveMatchesPage';
import { MatchCentrePage } from './pages/MatchCentrePage';
import { PredictionsPage } from './pages/PredictionsPage';
import { getMatches } from './api';

function SiteLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-copy">
      <SiteHeader />
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-7 sm:py-8">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-4 text-[10px] text-muted sm:px-7">
          <span className="font-bold tracking-[0.16em] text-copy">KRIKBUZZ LIVE</span>
          <span>Live score data is sourced from the configured match backend.</span>
        </div>
      </footer>
    </div>
  );
}

function DemoMatchPage() {
  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: getMatches,
    refetchInterval: 5000,
  });
  const activeDemo =
    matchesQuery.data?.find((match) => match.isDemo && match.status !== 'COMPLETED') ??
    matchesQuery.data?.find((match) => match.id === 'demo');
  const matchId = activeDemo?.id ?? 'demo';
  return <MatchCentrePage matchId={matchId} />;
}

function MatchRoutePage() {
  const { matchId = 'demo' } = useParams();
  return <MatchCentrePage matchId={matchId} />;
}

function NotFoundPage() {
  return (
    <section className="mx-auto max-w-xl border border-line bg-surface p-8 text-center">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">404 · NOT FOUND</p>
      <h1 className="mt-3 text-2xl font-bold text-copy">This page is unavailable</h1>
      <p className="mt-2 text-sm text-muted">The requested KRIKBUZZ LIVE route does not exist.</p>
      <Link
        className="mt-6 inline-flex items-center gap-2 text-sm font-bold text-lime hover:text-copy"
        to="/"
      >
        <ArrowLeft size={15} />
        Return home
      </Link>
    </section>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<SiteLayout />}>
        <Route element={<DemoMatchPage />} index />
        <Route element={<LiveMatchesPage />} path="live" />
        <Route element={<PredictionsPage />} path="predictions" />
        <Route element={<LeaderboardPage />} path="matches/:matchId/leaderboard" />
        <Route element={<MatchRoutePage />} path="matches/:matchId" />
        <Route element={<FanChatPage />} path="chat" />
        <Route element={<MatchAiPage />} path="ask-match-ai" />
        <Route element={<ProfilePage />} path="profile" />
        <Route element={<AuthPage />} path="auth" />
        <Route element={<AdminPage />} path="admin" />
        <Route element={<NotFoundPage />} path="*" />
      </Route>
    </Routes>
  );
}
