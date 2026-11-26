import { Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireAuth } from './components/RequireAuth';
import { EmptyState } from './components/UI';
import { Account } from './pages/Account';
import { Admin } from './pages/Admin';
import { Auth } from './pages/Auth';
import { Chat } from './pages/Chat';
import { Dashboard } from './pages/Dashboard';
import { Discover } from './pages/Discover';
import { Feed } from './pages/Feed';
import { Legal } from './pages/Legal';
import { Library } from './pages/Library';
import { Membership } from './pages/Membership';
import { Notifications } from './pages/Notifications';
import { Profile } from './pages/Profile';
import { Reader } from './pages/Reader';
import { Settings } from './pages/Settings';
import { StoryEditor } from './pages/StoryEditor';
import { StoryPage } from './pages/StoryPage';
import { Wallet } from './pages/Wallet';
import { WriterDashboard } from './pages/WriterDashboard';
import { usePrefs } from './lib/prefs';

export function App() {
  const { t } = usePrefs();
  return (
    <Routes>
      <Route path="/login" element={<Auth mode="login" />} />
      <Route path="/signup" element={<Auth mode="signup" />} />
      {/* Public: the sign-in wall links here, so they must open without a session. */}
      <Route path="/terms" element={<Legal doc="terms" />} />
      <Route path="/privacy" element={<Legal doc="privacy" />} />

      <Route
        path="/read/:storyId/:index"
        element={
          <RequireAuth>
            <Reader />
          </RequireAuth>
        }
      />

      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Discover />} />
        <Route path="/story/:slug" element={<StoryPage />} />
        <Route path="/feed" element={<Feed />} />
        <Route path="/chat/:roomId" element={<Chat />} />
        <Route path="/membership" element={<Membership />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/library" element={<Library />} />
        <Route path="/wallet" element={<Wallet />} />
        <Route path="/write" element={<WriterDashboard />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/write/:storyId" element={<StoryEditor />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/account" element={<Account />} />
        <Route path="/admin" element={<Admin />} />
        <Route
          path="*"
          element={
            <EmptyState
              title={t('notFoundTitle')}
              hint={t('notFoundHint')}
              action={
                <Link to="/" className="btn-primary mt-2">
                  {t('goHome')}
                </Link>
              }
            />
          }
        />
      </Route>
    </Routes>
  );
}
