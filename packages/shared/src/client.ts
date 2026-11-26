import type {
  AdPlacement,
  AdStats,
  ChatMessageView,
  ChatRoomView,
  MembershipPlanView,
  MembershipView,
  NotificationView,
  PhoneAuthChallenge,
  PostCommentView,
  PostView,
  AdminOverview,
  AdminPaymentRow,
  AdminPayoutRow,
  AdminReportRow,
  AdminStoryRow,
  AdminUserRow,
  AuthSession,
  AuthorAnalytics,
  AuthorSummary,
  ChapterContent,
  CoinPackView,
  CoinTransactionView,
  CommentView,
  EarningsSummary,
  KycView,
  MyProfileView,
  Paginated,
  PaymentOrderView,
  PayoutView,
  PublicUser,
  StoryDetail,
  StoryGifterView,
  StorySummary,
  SupporterView,
  SupportReply,
  WalletSnapshot,
} from './types.js';
import type { UnlockMethod } from './constants.js';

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

export interface QissoClientOptions {
  baseUrl: string;
  /** Return the current bearer token, or null when signed out. */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  fetchImpl?: typeof fetch;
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

/**
 * Thin typed client shared by web, iOS/Android and desktop. It owns no state beyond
 * the token getter, so each platform can plug in its own secure storage.
 */
export interface UnlockResult {
  unlocked: true;
  coinsSpent: number;
  unlockedWith: UnlockMethod | null;
  freeAt: string | null;
  wallet: WalletSnapshot;
}

export class QissoClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: QissoClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Query,
  ): Promise<T> {
    const token = await this.options.getToken?.();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await this.fetchImpl(`${this.baseUrl}${path}${toQuery(query)}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    const payload = text ? safeJson(text) : null;

    if (!response.ok) {
      const error = (payload as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        response.status,
        error?.code ?? 'request_failed',
        error?.message ?? `Request failed with ${response.status}`,
      );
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

  login(input: { email: string; password: string }) {
    return this.request<AuthSession>('POST', '/auth/login', input);
  }

  requestPhoneCode(phone: string) {
    return this.request<PhoneAuthChallenge>('POST', '/auth/phone/request', { phone });
  }

  verifyPhoneCode(input: { phone: string; code: string; displayName?: string }) {
    return this.request<AuthSession>('POST', '/auth/phone/verify', input);
  }

  socialSignIn(input: { provider: 'google' | 'facebook'; email?: string; displayName?: string }) {
    return this.request<AuthSession>('POST', '/auth/social', input);
  }

  me() {
    return this.request<PublicUser>('GET', '/me');
  }

  setMessagePrivacy(messagePrivacy: string) {
    return this.request<PublicUser>('PATCH', '/me/privacy', { messagePrivacy });
  }

  updateProfile(input: {
    displayName?: string;
    locale?: string;
    contentLocale?: string;
    avatarUrl?: string | null;
    phone?: string | null;
    birthDate?: string | null;
    gender?: 'FEMALE' | 'MALE' | 'OTHER' | null;
  }) {
    return this.request<PublicUser>('PATCH', '/me', input);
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
    return this.request<{ items: StorySummary[]; mode: 'PERSONALISED' | 'POPULAR' }>(
      'GET',
      '/feed/for-you',
      undefined,
      { limit },
    );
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
    return this.request<StorySummary[]>('GET', '/me/stories');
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
    return this.request<{ id: string; index: number }>('PATCH', `/chapters/${chapterId}`, input);
  }

  publishChapter(chapterId: string) {
    return this.request<{ id: string; status: string }>(
      'POST',
      `/chapters/${chapterId}/publish`,
    );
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

  followAuthor(authorId: string) {
    return this.request<{ following: boolean; followerCount: number }>(
      'POST',
      `/writers/${authorId}/follow`,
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

  shareStory(storyIdOrSlug: string, channel?: string) {
    return this.request<{ shareCount: number }>('POST', `/stories/${storyIdOrSlug}/share`, {
      channel,
    });
  }

  analytics() {
    return this.request<AuthorAnalytics>('GET', '/me/analytics');
  }

  recordAdImpression(input: { placement: AdPlacement; storyId?: string; network?: string }) {
    return this.request<{ status: string }>('POST', '/ads/impression', input);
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

  adminAds() {
    return this.request<AdStats>('GET', '/admin/ads');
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

  subscribeMembership(tier: string) {
    return this.request<MembershipView>('POST', '/membership', { tier });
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

  changePassword(currentPassword: string, newPassword: string) {
    return this.request<{ updated: boolean }>('POST', '/me/password', {
      currentPassword,
      newPassword,
    });
  }

  adminOverview() {
    return this.request<AdminOverview>('GET', '/admin/overview');
  }

  adminUsers(query: { q?: string; role?: string } = {}) {
    return this.request<AdminUserRow[]>('GET', '/admin/users', undefined, query);
  }

  adminUpdateUser(id: string, input: { banned?: boolean; role?: string }) {
    return this.request<{ id: string; banned: boolean; role: string }>(
      'PATCH',
      `/admin/users/${id}`,
      input,
    );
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

  adminUpdatePayout(id: string, status: string) {
    return this.request<{ id: string; status: string }>('PATCH', `/admin/payouts/${id}`, {
      status,
    });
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
