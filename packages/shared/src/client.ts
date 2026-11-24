import type {
  AdminOverview,
  AdminPaymentRow,
  AdminPayoutRow,
  AdminReportRow,
  AdminStoryRow,
  AdminUserRow,
  AuthSession,
  AuthorSummary,
  ChapterContent,
  CoinPackView,
  CoinTransactionView,
  CommentView,
  EarningsSummary,
  KycView,
  Paginated,
  PaymentOrderView,
  PayoutView,
  PublicUser,
  StoryDetail,
  StorySummary,
  SupportReply,
  WalletSnapshot,
} from './types.js';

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

export interface KathaClientOptions {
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
export class KathaClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: KathaClientOptions) {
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
    locale?: string;
  }) {
    return this.request<AuthSession>('POST', '/auth/register', input);
  }

  login(input: { email: string; password: string }) {
    return this.request<AuthSession>('POST', '/auth/login', input);
  }

  me() {
    return this.request<PublicUser>('GET', '/me');
  }

  updateProfile(input: {
    displayName?: string;
    locale?: string;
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

  getStory(slug: string) {
    return this.request<StoryDetail>('GET', `/stories/${encodeURIComponent(slug)}`);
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
    return this.request<{ unlocked: true; wallet: WalletSnapshot }>(
      'POST',
      `/chapters/${chapterId}/unlock`,
    );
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

  /** Local-only helper that simulates a successful Razorpay capture. */
  devCapture(orderId: string) {
    return this.request<{ status: string; coins: number; wallet: WalletSnapshot }>(
      'POST',
      '/payments/dev-capture',
      { orderId },
    );
  }

  gift(storyId: string, coins: number, message?: string) {
    return this.request<{ wallet: WalletSnapshot }>('POST', `/stories/${storyId}/gift`, {
      coins,
      message,
    });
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

  supportChat(message: string) {
    return this.request<SupportReply>('POST', '/support/chat', { message });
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
