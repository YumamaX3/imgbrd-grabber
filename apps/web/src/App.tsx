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
import { LibraryPage } from './pages/LibraryPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { SavedSearchesPage } from './pages/SavedSearchesPage';
import { MonitorsPage } from './pages/MonitorsPage';
import { HistoryPage } from './pages/HistoryPage';
import { NetworkPage } from './pages/NetworkPage';
import { SessionsPage } from './pages/SessionsPage';
import { LogsPage } from './pages/LogsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { BackupPage } from './pages/BackupPage';
import { AutomationsPage } from './pages/AutomationsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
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
        <Route path="sessions" element={<SessionsPage />} />
        <Route path="downloads" element={<DownloadsPage />} />
        <Route path="library" element={<LibraryPage />} />
        <Route path="favorites" element={<FavoritesPage />} />
        <Route path="saved-searches" element={<SavedSearchesPage />} />
        <Route path="monitors" element={<MonitorsPage />} />
        <Route path="sources" element={<SourcesPage />} />
        <Route path="automations" element={<AutomationsPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        <Route path="network" element={<NetworkPage />} />
        <Route path="logs" element={<LogsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="backup" element={<BackupPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="about" element={<AboutPage />} />
      </Route>
      <Route path="/home" element={<Navigate to="/" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
