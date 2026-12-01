import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ReaderDashboard as ReaderDashboardView, StringKey } from '@qisso/shared';
import { Cover } from '../components/Cover';
import { Icon, type IconName } from '../components/Icon';
import { StoryCard } from '../components/StoryCard';
import { Alert, Avatar, EmptyState, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { compactNumber, relativeDate } from '../lib/format';
import { usePrefs } from '../lib/prefs';

type Dashboard = ReaderDashboardView;

/** The ledger names the same movement the wallet screen names, in the reader's language. */
const TX_LABEL: Record<string, StringKey> = {
  PURCHASE: 'wTxPurchase',
  UNLOCK: 'wTxUnlock',
  GIFT: 'wTxGift',
  PROMO_BONUS: 'wTxPromo',
  REFUND: 'wTxRefund',
  ADMIN_ADJUSTMENT: 'wTxAdminAdjust',
  PAYOUT: 'wTxPayout',
};

/** A dashboard card: title, how many rows exist and where the full list lives. */
function Section({
  title,
  icon,
  count,
  href,
  children,
}: {
  title: string;
  icon: IconName;
  count?: number;
  href?: string;
  children: React.ReactNode;
}) {
  const { t } = usePrefs();
  return (
    <section className="card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
          <Icon name={icon} size={15} className="text-saffron-500" />
          {title}
          {typeof count === 'number' && count > 0 && (
            <span className="text-[11px] font-normal text-ink-400">{compactNumber(count)}</span>
          )}
        </h2>
        {href && (
          <Link to={href} className="flex items-center gap-1 text-[11px] font-semibold text-saffron-600">
            {t('dashboardSeeAll')}
            <Icon name="chevronRight" size={12} />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function Nothing() {
  const { t } = usePrefs();
  return <p className="py-2 text-xs text-ink-400">{t('dashboardNothingYet')}</p>;
}

/** One row shape for history, purchases and notifications: title, meta, right-hand fact. */
function Row({
  to,
  icon,
  title,
  meta,
  right,
}: {
  to: string;
  icon: IconName;
  title: string;
  meta: string;
  right?: string;
}) {
  return (
    <li>
      <Link
        to={to}
        className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-ink-200/60"
      >
        <Icon name={icon} size={14} className="shrink-0 text-saffron-500" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink-900">{title}</span>
          <span className="block truncate text-[11px] text-ink-500">{meta}</span>
        </span>
        {right && <span className="shrink-0 text-[11px] text-ink-400">{right}</span>}
      </Link>
    </li>
  );
}

export function ReaderDashboard() {
  const { user, loading: authLoading } = useAuth();
  const { t } = usePrefs();
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setData(await api.readerDashboard());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void load();
  }, [user, load]);

  if (authLoading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title={t('librarySignIn')}
        hint={t('librarySignInHint')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }
  if (loading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div>
        <p className="eyebrow">{t('readerDashboard')}</p>
        <h1 className="mt-1 text-2xl font-semibold">
          {t('dashboardGreeting', { name: user.displayName })}
        </h1>
        <p className="mt-1 text-xs text-ink-500">{t('dashboardSubtitle')}</p>
      </div>

      {error && <Alert>{error}</Alert>}

      {data && (
        <>
          {/* The four numbers a reader opens the app to check. */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Link to="/wallet" className="stat-tile">
              <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">
                {t('dashboardCoins')}
              </p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-gold-400">
                {compactNumber(data.wallet.coinBalance)}
              </p>
              <p className="mt-1 text-[11px] text-ink-500">
                {t('dashboardCoinsSpent', { coins: compactNumber(data.wallet.lifetimeSpent) })}
              </p>
            </Link>
            <Link to="/membership" className="stat-tile">
              <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">
                {t('dashboardSubscription')}
              </p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-ink-900">
                {data.subscription.tier ?? '—'}
              </p>
              <p className="mt-1 text-[11px] text-ink-500">
                {data.subscription.daysRemaining === null
                  ? t('dashboardNoSubscription')
                  : t('dashboardDaysLeft', { days: data.subscription.daysRemaining })}
              </p>
            </Link>
            <Link to="/library" className="stat-tile">
              <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">
                {t('library')}
              </p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-ink-900">
                {compactNumber(data.library.count)}
              </p>
            </Link>
            <Link to="/wallet" className="stat-tile">
              <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">
                {t('dashboardPurchased')}
              </p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-ink-900">
                {compactNumber(data.purchasedChapters.count)}
              </p>
              <p className="mt-1 text-[11px] text-ink-500">
                {t('dashboardCoinsSpent', { coins: compactNumber(data.purchasedChapters.coinsSpent) })}
              </p>
            </Link>
          </div>

          <Section title={t('continueReading')} icon="book" href="/library">
            {data.continueReading.length === 0 ? (
              <Nothing />
            ) : (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {data.continueReading.map((item) => (
                  <Link key={item.id} to={`/read/${item.id}/${item.lastChapter.index}`} className="group">
                    <Cover story={item} size="sm" className="group-hover:-translate-y-1" />
                    <p className="mt-1.5 line-clamp-2 text-[11px] font-semibold text-ink-900">
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-[10px] text-ink-500">
                      {t('chapter')} {item.lastChapter.index} · {item.percent}%
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </Section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t('library')} icon="bookmark" count={data.library.count} href="/library">
              {data.library.items.length === 0 ? (
                <Nothing />
              ) : (
                <div className="grid grid-cols-3 gap-3">
                  {data.library.items.map((story) => (
                    <StoryCard key={story.id} story={story} />
                  ))}
                </div>
              )}
            </Section>

            <Section
              title={t('favoritesTitle')}
              icon="heart"
              count={data.favorites.count}
              href="/library"
            >
              {data.favorites.items.length === 0 ? (
                <Nothing />
              ) : (
                <div className="grid grid-cols-3 gap-3">
                  {data.favorites.items.map((story) => (
                    <StoryCard key={story.id} story={story} />
                  ))}
                </div>
              )}
            </Section>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section
              title={t('readingHistory')}
              icon="clock"
              count={data.history.count}
              href="/history"
            >
              {data.history.items.length === 0 ? (
                <Nothing />
              ) : (
                <ul>
                  {data.history.items.map((row) => (
                    <Row
                      key={row.chapterId}
                      to={`/read/${row.storyId}/${row.chapterIndex}`}
                      icon="book"
                      title={row.storyTitle}
                      meta={`${t('chapter')} ${row.chapterIndex} · ${row.chapterTitle}`}
                      right={relativeDate(row.readAt)}
                    />
                  ))}
                </ul>
              )}
            </Section>

            <Section
              title={t('dashboardPurchased')}
              icon="lock"
              count={data.purchasedChapters.count}
              href="/wallet"
            >
              {data.purchasedChapters.items.length === 0 ? (
                <Nothing />
              ) : (
                <ul>
                  {data.purchasedChapters.items.map((row) => (
                    <Row
                      key={row.chapterId}
                      to={`/read/${row.storyId}/${row.chapterIndex}`}
                      icon="lock"
                      title={row.storyTitle}
                      meta={`${t('chapter')} ${row.chapterIndex} · ${row.chapterTitle}`}
                      right={`${row.coinsSpent} 🪙`}
                    />
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t('wallet')} icon="coin" href="/wallet">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-display text-2xl font-semibold text-gold-400">
                    {compactNumber(data.wallet.coinBalance)}
                  </p>
                  <p className="text-[11px] text-ink-500">{t('dashboardCoins')}</p>
                </div>
                <div className="text-right text-[11px] text-ink-500">
                  <p>
                    {t('coinsPurchased')}: {compactNumber(data.wallet.lifetimePurchased)}
                  </p>
                  <p>
                    {t('coinsSpent')}: {compactNumber(data.wallet.lifetimeSpent)}
                  </p>
                </div>
              </div>
              <ul className="mt-3 border-t border-ink-200 pt-2">
                {data.coins.items.length === 0 ? (
                  <Nothing />
                ) : (
                  data.coins.items.map((row) => (
                    <li key={row.id} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="min-w-0 truncate text-[11px] text-ink-600">
                        {TX_LABEL[row.type] ? t(TX_LABEL[row.type]!) : row.type} ·{' '}
                        {relativeDate(row.createdAt)}
                      </span>
                      <span
                        className={`shrink-0 text-[11px] font-semibold ${
                          row.delta >= 0 ? 'text-emerald-500' : 'text-red-500'
                        }`}
                      >
                        {row.delta >= 0 ? '+' : ''}
                        {compactNumber(row.delta)}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            </Section>

            <Section
              title={t('notifications')}
              icon="bell"
              count={data.notifications.unread}
              href="/notifications"
            >
              {data.notifications.items.length === 0 ? (
                <Nothing />
              ) : (
                <ul>
                  {data.notifications.items.map((row) => (
                    <Row
                      key={row.id}
                      to={row.href ?? '/notifications'}
                      icon="bell"
                      title={row.title}
                      meta={row.body ?? ''}
                      right={row.readAt ? undefined : '•'}
                    />
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <Section
            title={t('dashboardFollowing')}
            icon="users"
            count={data.followingWriters.count}
          >
            {data.followingWriters.items.length === 0 ? (
              <Nothing />
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {data.followingWriters.items.map((writer) => (
                  <li key={writer.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                    <Link to={`/author/${writer.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={writer.displayName} size={34} src={writer.avatarUrl} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink-900">
                          {writer.displayName}
                        </span>
                        <span className="block truncate text-[11px] text-ink-500">
                          {writer.latestChapter
                            ? t('dashboardFollowingLatest', {
                                title: writer.latestChapter.storyTitle,
                              })
                            : t('dashboardNoChapterYet')}
                        </span>
                      </span>
                    </Link>
                    {writer.latestChapter && (
                      <Link
                        to={`/read/${writer.latestChapter.storyId}/${writer.latestChapter.index}`}
                        className="shrink-0 text-[11px] font-semibold text-saffron-600"
                      >
                        {t('read')}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t('dashboardRecommended')} icon="spark" href="/for-you">
            {data.recommendedStories.length === 0 ? (
              <Nothing />
            ) : (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-8">
                {data.recommendedStories.map((item) => (
                  <StoryCard key={item.story.id} story={item.story} />
                ))}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
