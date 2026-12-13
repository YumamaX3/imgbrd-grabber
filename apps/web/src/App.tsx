import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './layout/AppShell';
import { OverviewPage } from './pages/OverviewPage';
import { ExplorePage } from './pages/ExplorePage';
import { DownloadsPage } from './pages/DownloadsPage';
import { SourcesPage } from './pages/SourcesPage';
import { SettingsPage } from './pages/SettingsPage';
import { AboutPage } from './pages/AboutPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlaceholderPage, placeholderSpecs } from './pages/PlaceholderPage';
import { SkeletonCard } from './components/Skeleton';
import { useAuthStatus } from './api/queries';

function RouteFallback() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading page">
      <SkeletonCard lines={4} />
      <SkeletonCard lines={2} />
    </div>
  );
}

/** Gate placed on the app shell; unauthenticated visits go home (setup/login still reachable). */
function ShellGate() {
  const auth = useAuthStatus();
  if (auth.isLoading) return <RouteFallback />;
  return <AppShell />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ShellGate />}>
        <Route index element={<OverviewPage />} />
        <Route path="explore" element={<ExplorePage />} />
        <Route path="sessions" element={<PlaceholderPage spec={placeholderSpecs.sessions} />} />
        <Route path="downloads" element={<DownloadsPage />} />
        <Route path="library" element={<PlaceholderPage spec={placeholderSpecs.library} />} />
        <Route path="favorites" element={<PlaceholderPage spec={placeholderSpecs.favorites} />} />
        <Route path="saved-searches" element={<PlaceholderPage spec={placeholderSpecs.savedSearches} />} />
        <Route path="monitors" element={<PlaceholderPage spec={placeholderSpecs.monitors} />} />
        <Route path="sources" element={<SourcesPage />} />
        <Route path="automations" element={<PlaceholderPage spec={placeholderSpecs.automations} />} />
        <Route path="history" element={<PlaceholderPage spec={placeholderSpecs.history} />} />
        <Route path="analytics" element={<PlaceholderPage spec={placeholderSpecs.analytics} />} />
        <Route path="network" element={<PlaceholderPage spec={placeholderSpecs.network} />} />
        <Route path="logs" element={<PlaceholderPage spec={placeholderSpecs.logs} />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="about" element={<AboutPage />} />
      </Route>
      <Route path="/home" element={<Navigate to="/" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
