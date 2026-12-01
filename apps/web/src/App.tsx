import { Suspense, lazy } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireAuth } from './components/RequireAuth';
import { EmptyState, Spinner } from './components/UI';
import { usePrefs } from './lib/prefs';

// Each screen is its own chunk: the first paint ships the shell, not the editor
// or the admin console.
const Account = lazy(() => import('./pages/Account').then((m) => ({ default: m.Account })));
const Admin = lazy(() => import('./pages/Admin').then((m) => ({ default: m.Admin })));
const AuthorProfile = lazy(() =>
  import('./pages/AuthorProfile').then((m) => ({ default: m.AuthorProfile })),
);
const Auth = lazy(() => import('./pages/Auth').then((m) => ({ default: m.Auth })));
const Chat = lazy(() => import('./pages/Chat').then((m) => ({ default: m.Chat })));
const Calls = lazy(() => import('./pages/Calls').then((m) => ({ default: m.Calls })));
const Coins = lazy(() => import('./pages/Coins').then((m) => ({ default: m.Coins })));
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Discover = lazy(() => import('./pages/Discover').then((m) => ({ default: m.Discover })));
const Feed = lazy(() => import('./pages/Feed').then((m) => ({ default: m.Feed })));
const Legal = lazy(() => import('./pages/Legal').then((m) => ({ default: m.Legal })));
const History = lazy(() => import('./pages/History').then((m) => ({ default: m.History })));
const Library = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })));
const ReadingListDetail = lazy(() =>
  import('./pages/ReadingListDetail').then((m) => ({ default: m.ReadingListDetail })),
);
const Membership = lazy(() =>
  import('./pages/Membership').then((m) => ({ default: m.Membership })),
);
const Notifications = lazy(() =>
  import('./pages/Notifications').then((m) => ({ default: m.Notifications })),
);
const NotificationSettings = lazy(() =>
  import('./pages/NotificationSettings').then((m) => ({ default: m.NotificationSettings })),
);
const Profile = lazy(() => import('./pages/Profile').then((m) => ({ default: m.Profile })));
const EditProfile = lazy(() =>
  import('./pages/EditProfile').then((m) => ({ default: m.EditProfile })),
);
const Reader = lazy(() => import('./pages/Reader').then((m) => ({ default: m.Reader })));
const Recovery = lazy(() => import('./pages/Recovery').then((m) => ({ default: m.Recovery })));
const Search = lazy(() => import('./pages/Search').then((m) => ({ default: m.Search })));
const ForYou = lazy(() => import('./pages/ForYou').then((m) => ({ default: m.ForYou })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const StoryEditor = lazy(() =>
  import('./pages/StoryEditor').then((m) => ({ default: m.StoryEditor })),
);
const ChapterEditor = lazy(() =>
  import('./pages/ChapterEditor').then((m) => ({ default: m.ChapterEditor })),
);
const StoryPage = lazy(() => import('./pages/StoryPage').then((m) => ({ default: m.StoryPage })));
const Wallet = lazy(() => import('./pages/Wallet').then((m) => ({ default: m.Wallet })));
const GroupJoin = lazy(() => import('./pages/GroupJoin').then((m) => ({ default: m.GroupJoin })));
const ReaderDashboard = lazy(() =>
  import('./pages/ReaderDashboard').then((m) => ({ default: m.ReaderDashboard })),
);

const WriterDashboard = lazy(() =>
  import('./pages/WriterDashboard').then((m) => ({ default: m.WriterDashboard })),
);

export function App() {
  const { t } = usePrefs();
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
      <Route path="/login" element={<Auth mode="login" />} />
      <Route path="/signup" element={<Auth mode="signup" />} />
      {/* Public: the sign-in wall links here, so they must open without a session. */}
      <Route path="/terms" element={<Legal doc="terms" />} />
      <Route path="/privacy" element={<Legal doc="privacy" />} />
      <Route path="/policy" element={<Legal doc="policy" />} />
      {/* Recovery has to work signed out — that is the whole point. */}
      <Route path="/forgot-password" element={<Recovery mode="forgot" />} />
      <Route path="/reset-password" element={<Recovery mode="reset" />} />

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
        <Route path="/author/:id" element={<AuthorProfile />} />
        <Route path="/feed" element={<Feed />} />
        <Route path="/chat/:roomId" element={<Chat />} />
        <Route path="/chat/join/:code" element={<GroupJoin />} />
        <Route path="/calls" element={<Calls />} />
        <Route path="/membership" element={<Membership />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/notifications/settings" element={<NotificationSettings />} />
        <Route path="/search" element={<Search />} />
        <Route path="/for-you" element={<ForYou />} />
        <Route path="/library" element={<Library />} />
        <Route path="/library/list/:id" element={<ReadingListDetail />} />
        <Route path="/history" element={<History />} />
        <Route path="/wallet" element={<Wallet />} />
        <Route path="/coins" element={<Coins />} />
        <Route path="/me" element={<ReaderDashboard />} />
        <Route path="/write" element={<WriterDashboard />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/write/:storyId" element={<StoryEditor />} />
        <Route path="/write/:storyId/chapter/:chapterId" element={<ChapterEditor />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/profile/edit" element={<EditProfile />} />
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
    </Suspense>
  );
}
