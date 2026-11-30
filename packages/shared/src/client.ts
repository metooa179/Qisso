import type {
  AdConfig,
  BlockedUserView,
  BookmarkView,
  ChapterFeedbackState,
  ReadingHistoryEntry,
  ReaderPolicy,
  FollowRequestView,
  AdFormat,
  AdPlacement,
  AdSettingsView,
  AdStats,
  AdUnitView,
  StoryAdSettings,
  WriterAdEarnings,
  CallConfigView,
  CallHistoryPage,
  CallView,
  ChatMessageView,
  ChatRoomMemberView,
  ChatRoomView,
  HomeFeedView,
  HomePreferenceView,
  MembershipPlanView,
  MembershipView,
  NotificationView,
  PhoneAuthChallenge,
  PostCommentView,
  PostView,
  AdminOverview,
  AdminRoleView,
  AdminPaymentRow,
  AdminPayoutRow,
  AdminKycRow,
  AdminModerationRow,
  AdminReportRow,
  AdminStoryRow,
  AdminUserRow,
  AdminUserDetail,
  AdminAuditRow,
  AdminCommentRow,
  AdminChatRow,
  AdminWriterRow,
  AdminSettlementRow,
  AdminBroadcastRow,
  AdminCallRow,
  AdminSystemView,
  AdminPaymentDetail,
  AuthSession,
  AuthSessionView,
  PayoutAccountView,
  AuthorAnalytics,
  AuthorSummary,
  FollowListPage,
  PublicProfileView,
  ChapterContent,
  ChapterDraft,
  ChapterVersion,
  ChapterVersionDetail,
  CoinPackView,
  CoinTransactionView,
  CommentView,
  EarningsSummary,
  KycView,
  LanguageCatalogueView,
  CategoryCatalogueView,
  CategoryView,
  LanguageView,
  MyProfileView,
  Paginated,
  PaymentOrderView,
  PayoutView,
  PublicUser,
  StoryDetail,
  StoryGifterView,
  StorySummary,
  StoreBillingView,
  StorePurchaseResult,
  StoryTranslationsView,
  SupporterView,
  WriterChapter,
  WriterStory,
  TdsSummary,
  SupportReply,
  WalletSnapshot,
} from './types.js';
import type {
  ChapterFeedbackKind,
  HomeSectionId,
  StorePlatform,
  UnlockMethod,
} from './constants.js';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * A 401 from these paths is about the credentials the user just typed, not about
 * the stored session, so they must not sign the user out.
 */
const CREDENTIAL_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/social',
  '/auth/phone/verify',
  '/auth/2fa/enable',
  '/auth/2fa/disable',
  '/auth/password/',
  '/auth/email/verify/confirm',
];

export interface DeviceInfo {
  id: string;
  name?: string;
}

export interface QissoClientOptions {
  baseUrl: string;
  /** Return the current bearer token, or null when signed out. */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Return the stored refresh token. When present, an expired access token is
   * rotated silently instead of ending the session.
   */
  getRefreshToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Called with every new session (sign-in, or a rotation) so the platform can
   * persist the new refresh token — the old one stops working the moment it does.
   */
  onSession?: (session: AuthSession) => void | Promise<void>;
  /**
   * Stable per-install id and human name, shown in the account's device list.
   * A function is allowed because native apps read the id from async storage.
   */
  device?: DeviceInfo | (() => DeviceInfo);
  fetchImpl?: typeof fetch;
  /**
   * Called when a request that carried a token comes back 401: the session is gone
   * (expired, revoked, banned) and the caller should drop it instead of showing a
   * signed-in shell whose every request fails.
   */
  onUnauthorized?: (error: ApiError) => void;
}

type Query = Record<string, string | number | boolean | undefined | null>;

function toQuery(query?: Query): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
}

/** What a store purchase looks like once the client has paid the store. */
export interface StorePurchaseInput {
  packId: string;
  platform: StorePlatform;
  productId: string;
  /** Play: purchase token. App Store: transaction id. */
  token: string;
  orderId?: string;
}

export interface UnlockResult {
  unlocked: true;
  coinsSpent: number;
  unlockedWith: UnlockMethod | null;
  freeAt: string | null;
  wallet: WalletSnapshot;
}

/**
 * Thin typed client shared by web, iOS/Android and desktop. It owns no state beyond
 * the token getter, so each platform can plug in its own secure storage.
 */
export class QissoClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  /** In-flight rotation, shared so parallel 401s do not burn each other's token. */
  private rotating: Promise<AuthSession | null> | null = null;

  constructor(private readonly options: QissoClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private headers(token: string | null, body?: unknown): Record<string, string> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const device = typeof this.options.device === 'function' ? this.options.device() : this.options.device;
    if (device) {
      headers['x-device-id'] = device.id;
      if (device.name) headers['x-device-name'] = device.name;
    }
    return headers;
  }

  /**
   * Trades the stored refresh token for a new pair. Concurrent callers share one
   * request: two rotations racing would present the same token twice, which the
   * server rightly reads as a replay.
   */
  private async rotate(): Promise<AuthSession | null> {
    if (!this.options.getRefreshToken) return null;
    if (!this.rotating) {
      this.rotating = (async () => {
        try {
          const refreshToken = await this.options.getRefreshToken?.();
          if (!refreshToken) return null;
          const response = await this.fetchImpl(`${this.baseUrl}/auth/refresh`, {
            method: 'POST',
            headers: this.headers(null, {}),
            body: JSON.stringify({ refreshToken }),
          });
          if (!response.ok) return null;
          const session = (await response.json()) as AuthSession;
          await this.options.onSession?.(session);
          return session;
        } catch {
          return null;
        } finally {
          this.rotating = null;
        }
      })();
    }
    return this.rotating;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Query,
    retried = false,
  ): Promise<T> {
    const token = await this.options.getToken?.();
    const response = await this.fetchImpl(`${this.baseUrl}${path}${toQuery(query)}`, {
      method,
      headers: this.headers(token ?? null, body),
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    const payload = text ? safeJson(text) : null;

    if (!response.ok) {
      const error = (payload as { error?: { code?: string; message?: string } } | null)?.error;
      const apiError = new ApiError(
        response.status,
        error?.code ?? 'request_failed',
        error?.message ?? `Request failed with ${response.status}`,
      );
      const credentialPath = CREDENTIAL_PATHS.some((prefix) => path.startsWith(prefix));
      if (response.status === 401 && token && !credentialPath) {
        // An access token that merely ran out is not a sign-out: rotate it once
        // and replay the request before telling the app the session is gone.
        const rotated = retried ? null : await this.rotate();
        if (rotated) return this.request<T>(method, path, body, query, true);
        this.options.onUnauthorized?.(apiError);
      }
      throw apiError;
    }
    return payload as T;
  }

  register(input: {
    email: string;
    password: string;
    displayName: string;
    role?: 'READER' | 'WRITER';
    /** System language: hi | en. */
    locale?: string;
    /** Rachana language: any catalogue language. */
    contentLocale?: string;
  }) {
    return this.request<AuthSession>('POST', '/auth/register', input);
  }

  login(input: { email: string; password: string; code?: string }) {
    return this.request<AuthSession>('POST', '/auth/login', input);
  }

  /** Starts TOTP enrolment; the returned secret is shown exactly once. */
  twoFactorSetup() {
    return this.request<{ secret: string; otpauthUrl: string }>('POST', '/auth/2fa/setup');
  }

  twoFactorEnable(code: string) {
    return this.request<{ twoFactorEnabled: boolean }>('POST', '/auth/2fa/enable', { code });
  }

  twoFactorDisable(input: { password: string; code: string }) {
    return this.request<{ twoFactorEnabled: boolean }>('POST', '/auth/2fa/disable', input);
  }

  requestPhoneCode(phone: string) {
    return this.request<PhoneAuthChallenge>('POST', '/auth/phone/request', { phone });
  }

  verifyPhoneCode(input: { phone: string; code: string; displayName?: string }) {
    return this.request<AuthSession>('POST', '/auth/phone/verify', input);
  }

  socialSignIn(input: {
    provider: 'google' | 'facebook' | 'apple';
    /** Authorization code from the provider's redirect; exchanged server-side. */
    code?: string;
    redirectUri?: string;
    /** Demo shortcut, honoured only when the server allows it. */
    email?: string;
    displayName?: string;
  }) {
    return this.request<AuthSession>('POST', '/auth/social', input);
  }

  requestEmailVerification() {
    return this.request<{ sent: boolean; alreadyVerified?: boolean; devLink?: string | null }>(
      'POST',
      '/auth/email/verify/request',
    );
  }

  confirmEmail(token: string) {
    return this.request<{ verified: boolean }>('POST', '/auth/email/verify/confirm', { token });
  }

  forgotPassword(email: string) {
    return this.request<{ sent: boolean; devLink?: string | null }>(
      'POST',
      '/auth/password/forgot',
      { email },
    );
  }

  resetPassword(input: { token: string; password: string }) {
    return this.request<{ updated: boolean }>('POST', '/auth/password/reset', input);
  }

  /** Recovery when the reader still has the phone but not the mailbox. */
  forgotPasswordOtp(phone: string) {
    return this.request<{ sent: boolean; devCode?: string | null; expiresInSeconds: number }>(
      'POST',
      '/auth/password/forgot/otp',
      { phone },
    );
  }

  resetPasswordOtp(input: { phone: string; code: string; password: string }) {
    return this.request<{ updated: boolean }>('POST', '/auth/password/reset/otp', input);
  }

  /** Exchanges a refresh token; the old one stops working immediately. */
  refreshSession(refreshToken: string) {
    return this.request<AuthSession>('POST', '/auth/refresh', { refreshToken });
  }

  /** Signs this device out and revokes its refresh token. */
  logout(refreshToken?: string) {
    return this.request<{ loggedOut: boolean }>('POST', '/auth/logout', { refreshToken });
  }

  /** Kills every session, including this one. */
  logoutEverywhere() {
    return this.request<{ loggedOut: boolean }>('POST', '/auth/logout-all');
  }

  /** Signed-in devices, newest activity first. */
  sessions() {
    return this.request<{ sessions: AuthSessionView[] }>('GET', '/me/sessions');
  }

  revokeSession(sessionId: string) {
    return this.request<{ revoked: boolean }>('DELETE', `/me/sessions/${sessionId}`);
  }

  /** Hides the account and ends every session; signing in again brings it back. */
  deactivateAccount(password: string) {
    return this.request<{ deactivated: boolean }>('POST', '/me/deactivate', { password });
  }

  /** DPDP portability: the whole account as a JSON document. */
  exportMyData() {
    return this.request<Record<string, unknown>>('GET', '/me/export');
  }

  /** DPDP erasure. `confirm` must literally read DELETE. */
  deleteAccount(input: { password: string; confirm: 'DELETE' }) {
    return this.request<{ deleted: boolean }>('POST', '/me/delete', input);
  }

  /** Reading position plus how far into the chapter the reader got. */
  saveProgress(storyId: string, input: { chapterId: string; percent?: number }) {
    return this.request<{ saved: boolean; percent: number }>(
      'POST',
      `/stories/${storyId}/progress`,
      input,
    );
  }

  registerPushToken(input: { token: string; platform: 'android' | 'ios' | 'web' }) {
    return this.request<{ registered: boolean; id: string; platform: string }>(
      'POST',
      '/notifications/push-token',
      input,
    );
  }

  removePushToken(token: string) {
    return this.request<{ removed: boolean }>('DELETE', '/notifications/push-token', { token });
  }

  storyTranslations(storyId: string) {
    return this.request<StoryTranslationsView>('GET', `/stories/${storyId}/translations`);
  }

  translateStory(storyId: string, input: { locale: string; chapterId?: string }) {
    return this.request<{
      story: { locale: string; title: string; description: string; provider: string };
      chapter: { chapterId: string; locale: string; title: string; body: string } | null;
    }>('POST', `/stories/${storyId}/translate`, input);
  }

  /** What the writer's TDS position looks like for the running financial year. */
  earningsTds() {
    return this.request<TdsSummary>('GET', '/earnings/tds');
  }

  me() {
    return this.request<PublicUser>('GET', '/me');
  }

  setMessagePrivacy(messagePrivacy: string) {
    return this.request<PublicUser>('PATCH', '/me/privacy', { messagePrivacy });
  }

  updateProfile(input: {
    displayName?: string;
    username?: string | null;
    bio?: string | null;
    country?: string | null;
    profileVisibility?: 'PUBLIC' | 'PRIVATE';
    locale?: string;
    contentLocale?: string;
    avatarUrl?: string | null;
    coverUrl?: string | null;
    phone?: string | null;
    birthDate?: string | null;
    gender?: 'FEMALE' | 'MALE' | 'OTHER' | null;
  }) {
    return this.request<PublicUser>('PATCH', '/me', input);
  }

  /** The whole home dashboard: every rail in one round trip. */
  home() {
    return this.request<HomeFeedView>('GET', '/home');
  }

  /** What this reader arranged on their home screen. */
  homePreferences() {
    return this.request<HomePreferenceView>('GET', '/me/home');
  }

  saveHomePreferences(input: {
    hiddenSections?: HomeSectionId[];
    interests?: string[];
    languages?: string[];
  }) {
    return this.request<HomePreferenceView>('PATCH', '/me/home', input);
  }

  discover(query: {
    q?: string;
    language?: string;
    category?: string;
    sort?: 'recent' | 'popular' | 'rating';
    cursor?: string;
    limit?: number;
  }) {
    return this.request<Paginated<StorySummary>>('GET', '/stories', undefined, query);
  }

  /** Ranked "For you" page; works signed out (popularity fallback). */
  forYou(limit = 24) {
    return this.request<{
      items: StorySummary[];
      mode: 'PERSONALISED' | 'POPULAR';
      /** True when the catalogue only holds the viewer's own stories, which the feed skips. */
      ownStoriesOnly?: boolean;
    }>('GET', '/feed/for-you', undefined, { limit });
  }

  getStory(slug: string) {
    return this.request<StoryDetail>('GET', `/stories/${encodeURIComponent(slug)}`);
  }

  similarStories(slug: string) {
    return this.request<StorySummary[]>('GET', `/stories/${encodeURIComponent(slug)}/similar`);
  }

  createStory(input: Record<string, unknown>) {
    return this.request<StorySummary>('POST', '/stories', input);
  }

  updateStory(id: string, input: Record<string, unknown>) {
    return this.request<StorySummary>('PATCH', `/stories/${id}`, input);
  }

  publishStory(id: string) {
    return this.request<StorySummary>('POST', `/stories/${id}/publish`);
  }

  myStories() {
    return this.request<WriterStory[]>('GET', '/me/stories');
  }

  getChapter(storyId: string, index: number) {
    return this.request<ChapterContent>('GET', `/stories/${storyId}/chapters/${index}`);
  }

  createChapter(storyId: string, input: Record<string, unknown>) {
    return this.request<{ id: string; index: number; isPremium: boolean; coinPrice: number }>(
      'POST',
      `/stories/${storyId}/chapters`,
      input,
    );
  }

  updateChapter(chapterId: string, input: Record<string, unknown>) {
    return this.request<WriterChapter>('PATCH', `/chapters/${chapterId}`, input);
  }

  publishChapter(chapterId: string) {
    return this.request<{ id: string; status: string }>(
      'POST',
      `/chapters/${chapterId}/publish`,
    );
  }

  /** The writer's own view of a chapter, published or not (PRD §13.2). */
  chapterDraft(chapterId: string) {
    return this.request<ChapterDraft>('GET', `/chapters/${chapterId}/draft`);
  }

  /** Scheduled release, or back to a plain draft when `publishAt` is null. */
  scheduleChapter(chapterId: string, publishAt: string | null) {
    return this.request<{ id: string; status: string; publishAt: string | null }>(
      'POST',
      `/chapters/${chapterId}/schedule`,
      { publishAt },
    );
  }

  /** Takes a live chapter down without deleting it. */
  unpublishChapter(chapterId: string) {
    return this.request<{ id: string; status: string }>(
      'POST',
      `/chapters/${chapterId}/unpublish`,
    );
  }

  deleteChapter(chapterId: string) {
    return this.request<{ deleted: boolean; chapters: WriterChapter[] }>(
      'DELETE',
      `/chapters/${chapterId}`,
    );
  }

  /** Drag-to-reorder writes the whole order back at once. */
  reorderChapters(storyId: string, ids: string[]) {
    return this.request<{ chapters: WriterChapter[] }>('POST', `/stories/${storyId}/chapters/order`, {
      ids,
    });
  }

  chapterVersions(chapterId: string) {
    return this.request<ChapterVersion[]>('GET', `/chapters/${chapterId}/versions`);
  }

  chapterVersion(chapterId: string, versionId: string) {
    return this.request<ChapterVersionDetail>(
      'GET',
      `/chapters/${chapterId}/versions/${versionId}`,
    );
  }

  /** Saves the current text as a snapshot the writer can return to. */
  saveChapterVersion(chapterId: string, label?: string) {
    return this.request<ChapterVersion>('POST', `/chapters/${chapterId}/versions`, { label });
  }

  restoreChapterVersion(chapterId: string, versionId: string) {
    return this.request<ChapterDraft>(
      'POST',
      `/chapters/${chapterId}/versions/${versionId}/restore`,
    );
  }

  /** A draft as the reader would see it, for the writer's preview screen. */
  chapterPreview(chapterId: string) {
    return this.request<ChapterContent>('GET', `/chapters/${chapterId}/preview`);
  }

  /** Takes a live story back to draft (PRD §13). */
  unpublishStory(id: string) {
    return this.request<StorySummary>('POST', `/stories/${id}/unpublish`);
  }

  /** The story page as the writer sees it while it is still a draft. */
  storyPreview(id: string) {
    return this.request<StoryDetail>('GET', `/stories/${id}/preview`);
  }

  /** Every chapter of a story in writer order, drafts included. */
  storyChapters(storyId: string) {
    return this.request<WriterChapter[]>('GET', `/stories/${storyId}/chapters`);
  }

  unlockChapter(chapterId: string) {
    return this.request<UnlockResult>('POST', `/chapters/${chapterId}/unlock`);
  }

  /** Spends one rewarded ad instead of coins. */
  unlockChapterWithAd(chapterId: string) {
    return this.request<UnlockResult>('POST', `/chapters/${chapterId}/unlock/ad`);
  }

  likeStory(storyId: string) {
    return this.request<{ liked: boolean; likeCount: number }>('POST', `/stories/${storyId}/like`);
  }

  rateStory(storyId: string, stars: number) {
    return this.request<{ myRating: number; ratingAverage: number; ratingCount: number }>(
      'POST',
      `/stories/${storyId}/rating`,
      { stars },
    );
  }

  comments(storyId: string) {
    return this.request<Paginated<CommentView>>('GET', `/stories/${storyId}/comments`);
  }

  addComment(storyId: string, body: string) {
    return this.request<CommentView>('POST', `/stories/${storyId}/comments`, { body });
  }

  /** Shelves the signed-in reader subscribed to, oldest first. */
  followingCategories() {
    return this.request<{ slugs: string[] }>('GET', '/categories/following');
  }

  /** Toggles one shelf; the feed boosts stories on it, including secondary shelves. */
  followCategory(slug: string) {
    return this.request<{ following: boolean; followedCount: number }>(
      'POST',
      `/categories/${encodeURIComponent(slug)}/follow`,
    );
  }

  followAuthor(authorId: string) {
    return this.request<{ following: boolean; followerCount: number }>(
      'POST',
      `/writers/${authorId}/follow`,
    );
  }

  /** Any account's public profile — readers included, not just writers. */
  userProfile(userId: string) {
    return this.request<PublicProfileView>('GET', `/users/${userId}`);
  }

  /**
   * Follows, unfollows, or asks to follow a private profile. One call for all
   * three because the server decides which one this is.
   */
  followUser(userId: string) {
    return this.request<{ following: boolean; requested: boolean; followerCount: number }>(
      'POST',
      `/users/${userId}/follow`,
    );
  }

  blockUser(userId: string) {
    return this.request<{ blocked: boolean }>('POST', `/users/${userId}/block`);
  }

  unblockUser(userId: string) {
    return this.request<{ blocked: boolean }>('DELETE', `/users/${userId}/block`);
  }

  blockedUsers() {
    return this.request<{ items: BlockedUserView[] }>('GET', '/me/blocks');
  }

  /** Requests waiting on a private profile the caller owns. */
  followRequests() {
    return this.request<{ items: FollowRequestView[] }>('GET', '/me/follow-requests');
  }

  respondFollowRequest(userId: string, action: 'ACCEPT' | 'DECLINE') {
    return this.request<{ status: 'ACCEPTED' | 'DECLINED' }>(
      'POST',
      `/me/follow-requests/${userId}`,
      { action },
    );
  }

  /** Reports a profile to moderation; the same queue as stories and comments. */
  reportProfile(userId: string, reason: string, details?: string) {
    return this.report({ targetType: 'USER', targetId: userId, reason, details });
  }

  userFollowers(userId: string, params: { cursor?: string; limit?: number } = {}) {
    return this.request<FollowListPage>(
      'GET',
      `/users/${userId}/followers`,
      undefined,
      params,
    );
  }

  userFollowing(userId: string, params: { cursor?: string; limit?: number } = {}) {
    return this.request<FollowListPage>(
      'GET',
      `/users/${userId}/following`,
      undefined,
      params,
    );
  }

  userStories(userId: string, params: { cursor?: string; limit?: number } = {}) {
    return this.request<Paginated<StorySummary>>(
      'GET',
      `/users/${userId}/stories`,
      undefined,
      params,
    );
  }

  getAuthor(authorId: string) {
    return this.request<AuthorSummary>('GET', `/writers/${authorId}`);
  }

  wallet() {
    return this.request<WalletSnapshot>('GET', '/wallet');
  }

  myProfile() {
    return this.request<MyProfileView>('GET', '/me/profile');
  }

  mySupporters() {
    return this.request<SupporterView[]>('GET', '/me/supporters');
  }

  transactions() {
    return this.request<CoinTransactionView[]>('GET', '/wallet/transactions');
  }

  coinPacks() {
    return this.request<CoinPackView[]>('GET', '/coin-packs');
  }

  createOrder(packId: string) {
    return this.request<PaymentOrderView>('POST', '/payments/orders', { packId });
  }

  library() {
    return this.request<
      Array<
        StorySummary & { lastChapter: { index: number; title: string }; lastReadAt: string }
      >
    >('GET', '/me/library');
  }

  verifyPayment(input: { orderId: string; paymentId: string; signature: string }) {
    return this.request<{ status: string; coins: number; wallet: WalletSnapshot }>(
      'POST',
      '/payments/verify',
      input,
    );
  }

  orderStatus(orderId: string) {
    return this.request<{
      orderId: string;
      status: 'CREATED' | 'PAID' | 'FAILED';
      coins: number;
      amountInPaise: number;
      providerOrderId: string;
      paidAt: string | null;
    }>('GET', `/payments/orders/${orderId}`);
  }

  /** Add or remove the story from the reader's shelf; returns the new state. */
  saveStory(storyIdOrSlug: string) {
    return this.request<{ saved: boolean }>('POST', `/stories/${storyIdOrSlug}/save`);
  }

  savedStories() {
    return this.request<StorySummary[]>('GET', '/me/saved');
  }

  /** Bookmark a chapter, or take the bookmark off. */
  toggleBookmark(chapterId: string) {
    return this.request<{ bookmarked: boolean }>('POST', `/chapters/${chapterId}/bookmark`);
  }

  bookmarks() {
    return this.request<BookmarkView[]>('GET', '/me/bookmarks');
  }

  readingHistory(limit = 50) {
    return this.request<ReadingHistoryEntry[]>('GET', '/me/history', undefined, { limit });
  }

  chapterFeedback(chapterId: string) {
    return this.request<ChapterFeedbackState>('GET', `/chapters/${chapterId}/feedback`);
  }

  sendChapterFeedback(chapterId: string, input: { kind: ChapterFeedbackKind; body?: string }) {
    return this.request<ChapterFeedbackState>('POST', `/chapters/${chapterId}/feedback`, input);
  }

  /** Offline and copy rules the reader must follow on this build. */
  readerPolicy() {
    return this.request<ReaderPolicy>('GET', '/reader/policy');
  }

  shareStory(storyIdOrSlug: string, channel?: string) {
    return this.request<{ shareCount: number }>('POST', `/stories/${storyIdOrSlug}/share`, {
      channel,
    });
  }

  analytics() {
    return this.request<AuthorAnalytics>('GET', '/me/analytics');
  }

  /** Kept for older clients; the Ad Manager records both impressions and clicks. */
  recordAdImpression(input: { placement: AdPlacement; storyId?: string; network?: string }) {
    return this.request<{ status: string }>('POST', '/ads/impression', input);
  }

  adConfig() {
    return this.request<AdConfig>('GET', '/ads/config');
  }

  /** Interface languages plus the writing catalogue, as the server currently has them. */
  languages() {
    return this.request<LanguageCatalogueView>('GET', '/languages');
  }

  /** The shelf catalogue. `all` is the admin view, inactive shelves included. */
  categories(includeInactive = false) {
    return this.request<CategoryCatalogueView>(
      'GET',
      includeInactive ? '/categories?all=1' : '/categories',
    );
  }

  adminAddCategory(input: {
    slug: string;
    label: string;
    english: string;
    group: string;
    sortOrder?: number;
  }) {
    return this.request<CategoryView>('POST', '/admin/categories', input);
  }

  adminUpdateCategory(
    slug: string,
    input: {
      label?: string;
      english?: string;
      group?: string;
      sortOrder?: number;
      active?: boolean;
    },
  ) {
    return this.request<CategoryView>('PATCH', `/admin/categories/${encodeURIComponent(slug)}`, input);
  }

  adminLanguages() {
    return this.request<LanguageView[]>('GET', '/admin/languages');
  }

  adminAddLanguage(input: {
    code: string;
    label: string;
    english: string;
    rtl?: boolean;
    content?: boolean;
    enabled?: boolean;
  }) {
    return this.request<LanguageView>('POST', '/admin/languages', input);
  }

  adminUpdateLanguage(
    code: string,
    input: { label?: string; english?: string; rtl?: boolean; content?: boolean; enabled?: boolean },
  ) {
    return this.request<LanguageView>('PATCH', `/admin/languages/${code}`, input);
  }

  recordAdEvent(input: {
    kind?: 'IMPRESSION' | 'CLICK';
    placement: AdPlacement;
    format?: AdFormat;
    network?: string;
    storyId?: string;
    chapterId?: string;
    country?: string;
  }) {
    return this.request<{ status: string; reason?: string }>('POST', '/ads/event', input);
  }

  adRewardEligibility(chapterId: string) {
    return this.request<{
      allowed: boolean;
      claimedToday: number;
      limitPerDay: number;
      reason: string | null;
    }>('GET', `/ads/reward-eligibility/${chapterId}`);
  }

  storyAdSettings(storyId: string) {
    return this.request<StoryAdSettings>('GET', `/stories/${storyId}/ads`);
  }

  updateStoryAds(storyId: string, input: { adsEnabled?: boolean; rewardedAdsEnabled?: boolean }) {
    return this.request<{ adsEnabled: boolean; rewardedAdsEnabled: boolean }>(
      'PATCH',
      `/stories/${storyId}/ads`,
      input,
    );
  }

  updateChapterAds(chapterId: string, input: { adEligible: boolean }) {
    return this.request<{ id: string; adEligible: boolean }>(
      'PATCH',
      `/chapters/${chapterId}/ads`,
      input,
    );
  }

  adEarnings() {
    return this.request<WriterAdEarnings>('GET', '/me/ad-earnings');
  }

  adminAdSettings(input: Partial<AdSettingsView>) {
    return this.request<AdSettingsView>('PATCH', '/admin/ads/settings', input);
  }

  adminAdNetwork(input: {
    key: string;
    enabled?: boolean;
    appId?: string | null;
    mediation?: boolean;
  }) {
    return this.request<AdConfig['networks'][number]>('PATCH', '/admin/ads/networks', input);
  }

  adminAdPlacement(input: {
    key: string;
    enabled?: boolean;
    formats?: string[];
    everyN?: number | null;
  }) {
    return this.request<AdConfig['placements'][number]>('PATCH', '/admin/ads/placements', input);
  }

  adminSaveAdUnit(input: {
    network: string;
    placement: string;
    format: string;
    unitId?: string | null;
    enabled?: boolean;
  }) {
    return this.request<AdUnitView>('POST', '/admin/ads/units', input);
  }

  adminDeleteAdUnit(id: string) {
    return this.request<{ deleted: boolean }>('DELETE', `/admin/ads/units/${id}`);
  }

  adminImportAdRevenue(input: {
    network: string;
    day: string;
    country?: string;
    impressions?: number;
    clicks?: number;
    revenuePaise?: number;
    fillRateBp?: number;
  }) {
    return this.request<{ network: string; day: string; revenuePaise: number }>(
      'POST',
      '/admin/ads/revenue',
      input,
    );
  }

  /** Which packs must be sold through the device's store, and under which ids. */
  storeBilling(platform?: StorePlatform) {
    return this.request<StoreBillingView>(
      'GET',
      '/payments/store',
      undefined,
      platform ? { platform } : undefined,
    );
  }

  /**
   * Hands a store purchase to the server for verification. The store already
   * charged the reader; this call is what credits the coins.
   */
  verifyStorePurchase(input: StorePurchaseInput) {
    return this.request<StorePurchaseResult>('POST', '/payments/store/verify', input);
  }

  /** Local-only helper that simulates a successful Razorpay capture. */
  devCapture(orderId: string) {
    return this.request<{ status: string; coins: number; wallet: WalletSnapshot }>(
      'POST',
      '/payments/dev-capture',
      { orderId },
    );
  }

  gift(storyId: string, input: { giftId?: string; coins?: number; message?: string }) {
    return this.request<{ wallet: WalletSnapshot }>('POST', `/stories/${storyId}/gift`, input);
  }

  storyGifters(storyId: string) {
    return this.request<StoryGifterView[]>('GET', `/stories/${storyId}/gifters`);
  }

  uploadMedia(data: string) {
    return this.request<{ url: string; kind: 'image' | 'video' }>('POST', '/uploads/media', {
      data,
    });
  }

  verifyUser(userId: string, verified: boolean) {
    return this.request<{ id: string; verified: boolean }>(
      'POST',
      `/admin/users/${userId}/verify`,
      { verified },
    );
  }

  adminAds(days?: number) {
    return this.request<AdStats>('GET', `/admin/ads${days ? `?days=${days}` : ''}`);
  }

  kyc() {
    return this.request<KycView>('GET', '/kyc');
  }

  submitKyc(pan: string, digilockerVerified = false) {
    return this.request<KycView>('POST', '/kyc', { pan, digilockerVerified });
  }

  earnings() {
    return this.request<EarningsSummary>('GET', '/earnings');
  }

  requestPayout(input: { coins: number; bankAccount: string; ifsc: string; accountHolderName: string }) {
    return this.request<PayoutView>('POST', '/payouts', input);
  }

  payouts() {
    return this.request<PayoutView[]>('GET', '/payouts');
  }

  payoutAccount() {
    return this.request<PayoutAccountView | null>('GET', '/payout-account');
  }

  savePayoutAccount(input: { bankAccount: string; ifsc: string; accountHolderName: string }) {
    return this.request<PayoutAccountView>('PUT', '/payout-account', input);
  }

  posts(limit = 20, authorId?: string) {
    return this.request<PostView[]>(
      'GET',
      '/posts',
      undefined,
      authorId ? { limit, authorId } : { limit },
    );
  }

  createPost(input: { body: string; imageUrl?: string; videoUrl?: string }) {
    return this.request<PostView>('POST', '/posts', input);
  }

  deletePost(id: string) {
    return this.request<{ id: string; deleted: boolean }>('DELETE', `/posts/${id}`);
  }

  likePost(id: string) {
    return this.request<{ liked: boolean; likeCount: number }>('POST', `/posts/${id}/like`);
  }

  commentOnPost(id: string, body: string) {
    return this.request<PostCommentView>('POST', `/posts/${id}/comments`, { body });
  }

  chatRooms() {
    return this.request<ChatRoomView[]>('GET', '/chat/rooms');
  }

  chatRoom(id: string) {
    return this.request<ChatRoomView>('GET', `/chat/rooms/${id}`);
  }

  chatMessages(roomId: string, after?: string) {
    return this.request<ChatMessageView[]>('GET', `/chat/rooms/${roomId}/messages`, undefined, {
      after,
    });
  }

  sendChatMessage(roomId: string, body: string) {
    return this.request<ChatMessageView>('POST', `/chat/rooms/${roomId}/messages`, { body });
  }

  joinChatRoom(roomId: string) {
    return this.request<ChatRoomView>('POST', `/chat/rooms/${roomId}/join`);
  }

  leaveChatRoom(roomId: string) {
    return this.request<{ id: string; left: boolean }>('POST', `/chat/rooms/${roomId}/leave`);
  }

  deleteChatMessage(messageId: string) {
    return this.request<{ id: string; deleted: boolean }>('DELETE', `/chat/messages/${messageId}`);
  }

  callConfig() {
    return this.request<CallConfigView>('GET', '/calls/config');
  }

  startCall(input: { calleeId: string; kind?: 'AUDIO' | 'VIDEO'; roomId?: string }) {
    return this.request<{ call: CallView; delivered: boolean }>('POST', '/calls', input);
  }

  call(id: string) {
    return this.request<CallView>('GET', `/calls/${id}`);
  }

  answerCall(id: string) {
    return this.request<CallView>('POST', `/calls/${id}/answer`);
  }

  declineCall(id: string) {
    return this.request<CallView>('POST', `/calls/${id}/decline`);
  }

  endCall(id: string) {
    return this.request<CallView>('POST', `/calls/${id}/end`);
  }

  sendCallSignal(id: string, input: { type: 'offer' | 'answer' | 'ice'; payload: unknown }) {
    return this.request<{ delivered: boolean }>('POST', `/calls/${id}/signal`, input);
  }

  callHistory(cursor?: string) {
    return this.request<CallHistoryPage>(
      'GET',
      `/calls/history${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
  }

  /** 60-second, single-purpose ticket for the realtime WebSocket. */
  realtimeTicket() {
    return this.request<{ ticket: string; expiresAt: string }>('POST', '/realtime/ticket');
  }

  presence(ids: string[]) {
    return this.request<Record<string, boolean>>(
      'GET',
      `/realtime/online?ids=${encodeURIComponent(ids.join(','))}`,
    );
  }

  adminCalls(query: { status?: string; userId?: string } = {}) {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.userId) params.set('userId', query.userId);
    const suffix = params.toString();
    return this.request<AdminCallRow[]>('GET', `/admin/calls${suffix ? `?${suffix}` : ''}`);
  }

  adminEndCall(id: string, note?: string) {
    return this.request<{ id: string; status: string; endedAt: string | null }>(
      'POST',
      `/admin/calls/${id}/end`,
      { note },
    );
  }

  createRoom(input: { name: string; description?: string }) {
    return this.request<ChatRoomView>('POST', '/chat/rooms', input);
  }

  updateRoom(roomId: string, input: { name?: string; description?: string | null }) {
    return this.request<ChatRoomView>('PATCH', `/chat/rooms/${roomId}`, input);
  }

  deleteRoom(roomId: string) {
    return this.request<{ id: string; deleted: boolean }>('DELETE', `/chat/rooms/${roomId}`);
  }

  roomMembers(roomId: string) {
    return this.request<ChatRoomMemberView[]>('GET', `/chat/rooms/${roomId}/members`);
  }

  openDirect(userId: string) {
    return this.request<ChatRoomView>('POST', '/chat/direct', { userId });
  }

  notifications() {
    return this.request<NotificationView[]>('GET', '/notifications');
  }

  markNotificationRead(id: string) {
    return this.request<{ id: string; read: boolean }>('POST', `/notifications/${id}/read`);
  }

  markAllNotificationsRead() {
    return this.request<{ updated: number }>('POST', '/notifications/read-all');
  }

  membershipPlans() {
    return this.request<MembershipPlanView[]>('GET', '/membership/plans');
  }

  myMembership() {
    return this.request<MembershipView>('GET', '/membership');
  }

  /** Opens a Razorpay order for one period of `tier`. */
  createMembershipOrder(tier: string) {
    return this.request<PaymentOrderView>('POST', '/membership/orders', { tier });
  }

  /**
   * Activates a membership from a paid order. Dev boxes (`ALLOW_DEV_PAYMENTS`)
   * may activate without an order; production answers 402 `payment_required`.
   */
  subscribeMembership(tier: string, orderId?: string) {
    return this.request<MembershipView>('POST', '/membership', {
      tier,
      ...(orderId ? { orderId } : {}),
    });
  }

  cancelMembership() {
    return this.request<MembershipView>('DELETE', '/membership');
  }

  uploadCover(data: string) {
    return this.request<{ url: string }>('POST', '/uploads/cover', { data });
  }

  supportChat(message: string, locale?: string) {
    return this.request<SupportReply>('POST', '/support/chat', { message, locale });
  }

  supportFaq() {
    return this.request<{ topics: Array<{ id: string; question: string }> }>('GET', '/support/faq');
  }

  /** The response carries a fresh token because other sessions are revoked. */
  changePassword(currentPassword: string, newPassword: string) {
    return this.request<{ updated: boolean; token: string; refreshToken?: string }>(
      'POST',
      '/me/password',
      { currentPassword, newPassword },
    );
  }

  adminRoles() {
    return this.request<AdminRoleView>('GET', '/admin/roles');
  }

  adminOverview() {
    return this.request<AdminOverview>('GET', '/admin/overview');
  }

  adminUsers(query: { q?: string; role?: string } = {}) {
    return this.request<AdminUserRow[]>('GET', '/admin/users', undefined, query);
  }

  adminUpdateUser(
    id: string,
    input: {
      banned?: boolean;
      banReason?: string;
      bannedUntil?: string | null;
      role?: string;
      verified?: boolean;
      verifiedTier?: string | null;
    },
  ) {
    return this.request<{
      id: string;
      banned: boolean;
      banReason: string | null;
      bannedUntil: string | null;
      role: string;
      verified: boolean;
    }>('PATCH', `/admin/users/${id}`, input);
  }

  /** One account, everything about it: wallet, KYC, devices, ledger, history. */
  adminUser(id: string) {
    return this.request<AdminUserDetail>('GET', `/admin/users/${id}`);
  }

  adminAdjustCoins(id: string, input: { delta: number; reason: string }) {
    return this.request<{ id: string; coinBalance: number; delta: number }>(
      'POST',
      `/admin/users/${id}/coins`,
      input,
    );
  }

  adminAudit(query: { action?: string; targetType?: string; limit?: number } = {}) {
    return this.request<AdminAuditRow[]>('GET', '/admin/audit', undefined, query);
  }

  adminWriters(limit = 20) {
    return this.request<AdminWriterRow[]>('GET', '/admin/writers', undefined, { limit });
  }

  adminComments(query: { q?: string; hidden?: boolean; limit?: number } = {}) {
    return this.request<AdminCommentRow[]>('GET', '/admin/comments', undefined, query);
  }

  adminHideComment(id: string, hidden: boolean) {
    return this.request<{ id: string; hidden: boolean }>('PATCH', `/admin/comments/${id}`, {
      hidden,
    });
  }

  adminChatMessages(query: { q?: string; roomId?: string } = {}) {
    return this.request<AdminChatRow[]>('GET', '/admin/chat/messages', undefined, query);
  }

  adminPayment(id: string) {
    return this.request<AdminPaymentDetail>('GET', `/admin/payments/${id}`);
  }

  adminRefundPayment(id: string, reason: string) {
    return this.request<{
      id: string;
      status: string;
      coinsClawedBack: number;
      shortfallCoins: number;
      coinBalance: number;
      refundId: string | null;
    }>('POST', `/admin/payments/${id}/refund`, { reason });
  }

  adminPayoutStatus(id: string) {
    return this.request<{
      id: string;
      status: string;
      utr: string | null;
      provider: string;
      railStatus?: string;
      synced: boolean;
      note?: string;
    }>('GET', `/admin/payouts/${id}/status`);
  }

  adminSettlements(limit = 30) {
    return this.request<AdminSettlementRow[]>('GET', '/admin/settlements', undefined, { limit });
  }

  /** CSV exports need the raw body, not JSON, so they bypass `request`. */
  async adminExport(kind: 'payouts' | 'tds', period?: string): Promise<string> {
    const token = await this.options.getToken?.();
    const response = await this.fetchImpl(
      `${this.baseUrl}/admin/exports/${kind}.csv${toQuery({ period })}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw new ApiError(response.status, 'export_failed', 'Export failed');
    return response.text();
  }

  adminScheduleStory(id: string, input: { publishAt?: string | null; featuredRank?: number | null }) {
    return this.request<{ id: string; publishAt: string | null; featuredRank: number | null }>(
      'PATCH',
      `/admin/stories/${id}/schedule`,
      input,
    );
  }

  adminBulkStories(input: { ids: string[]; status: string }) {
    return this.request<{ updated: number; ids: string[]; status: string }>(
      'POST',
      '/admin/stories/bulk',
      input,
    );
  }

  adminSetChapterStatus(id: string, status: 'DRAFT' | 'PUBLISHED') {
    return this.request<{ id: string; status: string }>('PATCH', `/admin/chapters/${id}`, {
      status,
    });
  }

  adminBroadcast(input: { title: string; body: string; href?: string; segment?: string }) {
    return this.request<{ id: string; recipients: number; pushed: number }>(
      'POST',
      '/admin/broadcast',
      input,
    );
  }

  adminBroadcasts() {
    return this.request<AdminBroadcastRow[]>('GET', '/admin/broadcasts');
  }

  adminSystem() {
    return this.request<AdminSystemView>('GET', '/admin/system');
  }

  adminAlertTest() {
    return this.request<{ configured: boolean; sent: boolean }>('POST', '/admin/system/alert-test');
  }

  featuredStories(language?: string) {
    return this.request<StorySummary[]>('GET', '/stories/featured', undefined, { language });
  }

  adminStories(query: { status?: string; q?: string } = {}) {
    return this.request<AdminStoryRow[]>('GET', '/admin/stories', undefined, query);
  }

  adminUpdateStory(id: string, status: string) {
    return this.request<{ id: string; status: string }>('PATCH', `/admin/stories/${id}`, {
      status,
    });
  }

  adminPayments(status?: string) {
    return this.request<AdminPaymentRow[]>('GET', '/admin/payments', undefined, { status });
  }

  adminPayouts(status?: string) {
    return this.request<AdminPayoutRow[]>('GET', '/admin/payouts', undefined, { status });
  }

  adminRunSettlement() {
    return this.request<{ paid: { authorId: string; coins: number }[]; skipped: unknown[] }>(
      'POST',
      '/admin/payouts/run',
    );
  }

  adminUpdatePayout(id: string, status: string) {
    return this.request<{ id: string; status: string }>('PATCH', `/admin/payouts/${id}`, {
      status,
    });
  }

  /** Releases the money; without a UTR the server asks for a manual reference. */
  adminPayPayout(id: string, input: { utr?: string } = {}) {
    return this.request<{
      id: string;
      status: string;
      utr?: string | null;
      provider?: string;
      needsManualUtr?: boolean;
    }>('POST', `/admin/payouts/${id}/pay`, input);
  }

  adminKycQueue(status = 'PENDING') {
    return this.request<AdminKycRow[]>('GET', '/admin/kyc', undefined, { status });
  }

  adminReviewKyc(id: string, input: { status: 'VERIFIED' | 'REJECTED'; note?: string }) {
    return this.request<{ id: string; status: string }>('PATCH', `/admin/kyc/${id}`, input);
  }

  adminModerationQueue() {
    return this.request<AdminModerationRow[]>('GET', '/admin/moderation/queue');
  }

  adminReviewStory(id: string, input: { status: 'APPROVED' | 'REJECTED'; note?: string }) {
    return this.request<{ id: string; status: string; reviewStatus: string }>(
      'PATCH',
      `/admin/stories/${id}/review`,
      input,
    );
  }

  adminReports(status = 'OPEN') {
    return this.request<AdminReportRow[]>('GET', '/admin/reports', undefined, { status });
  }

  adminResolveReport(id: string, action: 'DISMISS' | 'HIDE_TARGET' | 'BAN_AUTHOR') {
    return this.request<{ id: string; status: string }>('PATCH', `/admin/reports/${id}`, {
      action,
    });
  }

  report(input: { targetType: string; targetId: string; reason: string; details?: string }) {
    return this.request<{ id: string; status: string }>('POST', '/reports', input);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}
