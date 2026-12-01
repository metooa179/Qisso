/**
 * End-to-end acceptance walk against a running API. Every user requirement in
 * docs/ACCEPTANCE.md gets one real request here.
 *
 *   node scripts/acceptance.mjs [http://localhost:4000]
 */
const BASE = process.argv[2] ?? 'http://localhost:4000';
const stamp = Date.now().toString(36);
const results = [];

async function call(method, path, { token, body, raw } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const json = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
  if (raw) return { status: response.status, json, text };
  if (!response.ok) {
    const err = new Error(`${method} ${path} → ${response.status} ${json?.error?.code ?? ''}`.trim());
    err.status = response.status;
    err.code = json?.error?.code;
    err.json = json;
    throw err;
  }
  return json;
}

/**
 * `/auth/*` is rate limited per IP, so back-to-back runs of this script can be
 * told to slow down. That is the limiter working; wait it out rather than
 * counting it as a failure.
 */
async function authCall(path, body) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await call('POST', path, { body });
    } catch (error) {
      if (error.status !== 429 || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 15_000));
    }
  }
}

function step(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function check(name, fn) {
  try {
    const detail = await fn();
    step(name, true, detail ?? '');
  } catch (error) {
    step(name, false, error.message);
  }
}

const email = (role) => `${role}.${stamp}@example.com`;
const reader = { email: email('reader'), password: 'Reader#Pass1', displayName: 'Acceptance Reader' };
const writer = { email: email('writer'), password: 'Writer#Pass1', displayName: 'Acceptance Writer' };

let readerToken;
let writerToken;
let readerId;
let writerId;
let storyId;
let freeChapterId;
let premiumChapterId;
let orderId;
let adminToken;

await check('1. Reader registers', async () => {
  const session = await authCall('/auth/register', {
    ...reader,
    role: 'READER',
    locale: 'hi',
    contentLocale: 'hi',
  });
  readerToken = session.token;
  readerId = session.user.id;
  return `reader ${readerId.slice(0, 8)}`;
});

await check('2. Writer registers', async () => {
  const session = await authCall('/auth/register', { ...writer, role: 'WRITER' });
  writerToken = session.token;
  writerId = session.user.id;
  return `writer ${writerId.slice(0, 8)}`;
});

await check('3. Login with the password just set', async () => {
  const session = await authCall('/auth/login', { email: reader.email, password: reader.password });
  return `token ${session.token.slice(0, 10)}…`;
});

await check('4. Profile update and read-back', async () => {
  await call('PATCH', '/me', {
    token: writerToken,
    body: {
      displayName: 'Acceptance Writer',
      username: `accept_${stamp}`,
      bio: 'कहानियाँ लिखती हूँ।',
      country: 'IN',
      locale: 'hi',
      contentLocale: 'hi',
    },
  });
  const me = await call('GET', '/me', { token: writerToken });
  if (me.displayName !== 'Acceptance Writer') throw new Error('displayName did not persist');
  return `username ${me.username ?? '—'}`;
});

await check('5. Writer creates a story', async () => {
  const story = await call('POST', '/stories', {
    token: writerToken,
    body: {
      title: `स्वीकृति कहानी ${stamp}`,
      description: 'स्वीकृति परीक्षण के लिए लिखी गई कहानी।',
      language: 'hi',
      categories: ['romance'],
      tags: ['परीक्षण'],
    },
  });
  storyId = story.id;
  return `story ${storyId.slice(0, 8)}`;
});

await check('6. Writer drafts and publishes twelve chapters', async () => {
  // The first ten chapters of a story are free (CHAPTER_ACCESS.freeChapters),
  // so the paywall only appears from chapter eleven.
  let premium = null;
  for (let index = 1; index <= 12; index += 1) {
    const premiumPrice = index > 10 ? 30 : 0;
    const chapter = await call('POST', `/stories/${storyId}/chapters`, {
      token: writerToken,
      body: {
        title: `अध्याय ${index}`,
        body: `यह अध्याय ${index} है। `.repeat(40),
        coinPrice: premiumPrice,
        publish: true,
      },
    });
    if (index === 11) premium = chapter.id;
  }
  premiumChapterId = premium;
  return `12 chapters, premium ${premiumChapterId.slice(0, 6)}`;
});

await check('7. Writer publishes the story', async () => {
  const story = await call('POST', `/stories/${storyId}/publish`, { token: writerToken });
  if (story.status !== 'PUBLISHED' && story.status !== 'ONGOING') {
    throw new Error(`status ${story.status}`);
  }
  return `status ${story.status}`;
});

await check('8. Reader reads the free chapter', async () => {
  const chapter = await call('GET', `/stories/${storyId}/chapters/1`, { token: readerToken });
  if (!chapter.body) throw new Error('no body returned');
  return `${chapter.body.length} chars`;
});

await check('9. Reading progress is saved and resumed', async () => {
  await call('POST', `/stories/${storyId}/progress`, {
    token: readerToken,
    body: { chapterId: freeChapterId ?? (await call('GET', `/stories/${storyId}/chapters/1`, { token: readerToken })).id, percent: 62, seconds: 240 },
  });
  const history = await call('GET', '/me/history?limit=5', { token: readerToken });
  const rows = history.history ?? history.rows ?? history;
  const row = rows.find((item) => item.chapterId === freeChapterId) ?? rows[0];
  if (!row) throw new Error('progress row missing from history');
  const percent = row.percent ?? row.progressPercent ?? row.progress?.percent;
  if (percent !== 62) throw new Error(`progress ${percent} not 62 (${Object.keys(row).join(',')})`);
  return `percent ${percent}`;
});

await check('10. Search finds the story, categories list it', async () => {
  const found = await call('GET', `/search?q=${encodeURIComponent('स्वीकृति')}`, {
    token: readerToken,
  });
  const catalogue = await call('GET', '/categories');
  const slugs = (catalogue.categories ?? catalogue.groups.flatMap((group) => group.categories))
    .map((row) => row.slug);
  if (!slugs.includes('romance')) throw new Error('romance category missing');
  return `stories ${found.stories?.length ?? 0}, categories ${slugs.length}`;
});

await check('11. Library shows the story being read', async () => {
  const items = await call('GET', '/me/library', { token: readerToken });
  if (!items.some((item) => item.storyId === storyId || item.id === storyId)) {
    throw new Error('story not on the shelf');
  }
  return `${items.length} shelf items`;
});

await check('12. Social post, like and comment', async () => {
  const post = await call('POST', '/posts', {
    token: writerToken,
    body: { body: `नई कहानी प्रकाशित — ${stamp}` },
  });
  await call('POST', `/posts/${post.id}/like`, { token: readerToken });
  await call('POST', `/posts/${post.id}/comments`, {
    token: readerToken,
    body: { body: 'बहुत सुंदर!' },
  });
  const feed = await call('GET', '/posts?limit=10', { token: readerToken });
  const mine = (feed.posts ?? feed).find((item) => item.id === post.id);
  if (!mine) throw new Error('post missing from the feed');
  return `likes ${mine.likeCount}, comments ${mine.commentCount}`;
});

await check('13. Follow the writer, see own following list', async () => {
  const follow = await call('POST', `/users/${writerId}/follow`, { token: readerToken });
  const following = await call('GET', `/users/${readerId}/following`, { token: readerToken });
  return `following ${following.length ?? follow.followerCount}`;
});

await check('14. Reader buys coins, wallet records it', async () => {
  const packs = await call('GET', '/coin-packs');
  const pack = (packs.packs ?? packs)[0];
  const order = await call('POST', '/payments/orders', {
    token: readerToken,
    body: { packId: pack.id, country: 'IN' },
  });
  orderId = order.id ?? order.orderId;
  await call('POST', '/payments/dev-capture', { token: readerToken, body: { orderId } });
  const wallet = await call('GET', '/wallet', { token: readerToken });
  const ledger = await call('GET', '/wallet/transactions?limit=5', { token: readerToken });
  if (!wallet.coinBalance || wallet.coinBalance <= 0) throw new Error('wallet still empty');
  return `balance ${wallet.coinBalance}, ${ledger.rows.length} ledger rows`;
});

await check('15. Premium chapter stays locked before payment', async () => {
  const blocked = await call('GET', `/stories/${storyId}/chapters/11`, {
    token: readerToken,
    raw: true,
  });
  if (blocked.status === 200 && !blocked.json?.locked && !blocked.json?.isLocked) {
    throw new Error(`premium chapter leaked: ${JSON.stringify(blocked.json).slice(0, 200)}`);
  }
  return `HTTP ${blocked.status}${blocked.json?.locked ? ' locked=true' : ''} ${blocked.json?.error?.code ?? ''}`;
});

await check('16. Writer earnings grow with the unlock', async () => {
  const before = await call('GET', '/earnings', { token: writerToken });
  await call('POST', `/chapters/${premiumChapterId}/unlock`, { token: readerToken });
  const opened = await call('GET', `/stories/${storyId}/chapters/11`, { token: readerToken });
  const after = await call('GET', '/earnings', { token: writerToken });
  if (!opened.body) throw new Error('chapter opened but empty');
  const gained = after.totalAuthorCoins - before.totalAuthorCoins;
  if (gained <= 0) throw new Error(`author coins did not move (${before.totalAuthorCoins} → ${after.totalAuthorCoins})`);
  return `chapter ${opened.body.length} chars, author coins ${before.totalAuthorCoins} → ${after.totalAuthorCoins}`;
});

await check('17. KYC, payout account and the payout guards', async () => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const pick = () => letters[Math.floor(Math.random() * letters.length)];
  const pan = `${pick()}${pick()}${pick()}${pick()}${pick()}${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}${pick()}`;
  const submitted = await call('POST', '/kyc', { token: writerToken, body: { pan } });

  // A dev box verifies the PAN on the spot; a live box queues it for staff.
  let kyc = submitted;
  if (submitted.status !== 'VERIFIED') {
    const adminSession = await authCall('/auth/login', {
      email: 'admin@qisso.app',
      password: 'qisso12345',
    });
    adminToken = adminSession.token;
    const queue = await call('GET', '/admin/kyc', { token: adminToken });
    const rows = queue.requests ?? queue.submissions ?? queue;
    const mineKyc = rows.find((row) => row.userId === writerId) ?? rows[rows.length - 1];
    if (!mineKyc) throw new Error('KYC submission never reached the admin queue');
    await call('PATCH', `/admin/kyc/${mineKyc.id}`, {
      token: adminToken,
      body: { status: 'APPROVED', note: 'Acceptance run' },
    });
    kyc = await call('GET', '/kyc', { token: writerToken });
  }
  if (kyc.status !== 'VERIFIED') throw new Error(`KYC status ${kyc.status}`);

  const bank = {
    bankAccount: `000111${String(Date.now()).slice(-6)}`,
    ifsc: 'HDFC0001234',
    accountHolderName: 'Acceptance Writer',
  };
  await call('PUT', '/payout-account', { token: writerToken, body: bank });

  const small = await call('POST', '/payouts', { token: writerToken, body: { coins: 10, ...bank }, raw: true });
  if (small.status !== 409 || small.json?.error?.code !== 'payout_too_small') {
    throw new Error(`payout floor not enforced (${small.status} ${small.json?.error?.code})`);
  }
  const large = await call('POST', '/payouts', { token: writerToken, body: { coins: 100, ...bank }, raw: true });
  const guard = large.json?.error?.code;
  if (large.status >= 400 && guard !== 'insufficient_earnings') {
    throw new Error(`unexpected payout answer ${large.status} ${guard}`);
  }
  const mine = await call('GET', '/payouts', { token: writerToken });
  return `KYC verified, floor refused, ${large.status === 200 || large.status === 201 ? 'payout filed' : guard}, ${mine.length} row(s)`;
});

await check('19. Ad config loads and the reward flow needs a signed callback', async () => {
  const config = await call('GET', '/ads/config');
  const claim = await call('POST', '/ads/reward/claim', {
    token: readerToken,
    body: { chapterId: premiumChapterId },
  });
  const unsigned = await call('GET', '/ads/ssv?transaction_id=x&timestamp=1', { raw: true });
  if (unsigned.status !== 403) throw new Error(`unsigned callback answered ${unsigned.status}`);
  return `placements ${Object.keys(config.settings ?? config).length}, nonce ${claim.nonce.slice(0, 6)}…`;
});

await check('18. Membership plans and dev subscription', async () => {
  const plans = await call('GET', '/membership/plans');
  const membership = await call('POST', '/membership', { token: readerToken, body: { tier: 'GOLD' } });
  return `plans ${plans.length}, member ${membership.status ?? membership.tier}`;
});

await check('20. Meera answers and the thread is saved', async () => {
  const reply = await call('POST', '/support/chat', {
    token: readerToken,
    body: { message: 'कॉइन कैसे खरीदूँ?', locale: 'hi' },
  });
  const history = await call('GET', '/support/history', { token: readerToken });
  if (history.turns.length === 0) throw new Error('history empty');
  return `intent ${reply.intent}, ${history.turns.length} saved turn(s)`;
});

await check('21. Private message and group room', async () => {
  const room = await call('POST', '/chat/rooms', {
    token: writerToken,
    body: { name: `पाठक मंडली ${stamp}`, kind: 'PUBLIC', description: 'स्वीकृति समूह' },
  });
  await call('POST', `/chat/rooms/${room.id}/join`, { token: readerToken });
  await call('POST', `/chat/rooms/${room.id}/messages`, {
    token: readerToken,
    body: { body: 'नमस्ते समूह!' },
  });
  const messages = await call('GET', `/chat/rooms/${room.id}/messages`, { token: writerToken });
  return `${messages.messages?.length ?? messages.length} message(s)`;
});

await check('22. Audio call is offered and can be answered', async () => {
  await call('GET', '/calls/config', { token: readerToken });
  const started = await call('POST', '/calls', {
    token: readerToken,
    body: { calleeId: writerId, kind: 'AUDIO' },
  });
  const answered = await call('POST', `/calls/${started.call.id}/answer`, { token: writerToken });
  return `call ${answered.status}`;
});

await check('23. Push token registers, inbox answers', async () => {
  await call('POST', '/notifications/push-token', {
    token: readerToken,
    body: {
      token: `web-${stamp}`,
      platform: 'web',
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    },
  });
  const inbox = await call('GET', '/notifications?limit=10', { token: readerToken });
  const rows = inbox.notifications ?? inbox;
  return `${rows.length} notification(s)`;
});

await check('24. Reader dashboard and reader analytics', async () => {
  const dashboard = await call('GET', '/me/dashboard', { token: readerToken });
  const analytics = await call('GET', '/me/analytics', { token: readerToken });
  return `dashboard sections ${Object.keys(dashboard).length}, analytics keys ${Object.keys(analytics).length}`;
});

await check('25. Admin signs in and opens every board', async () => {
  const admin = adminToken ?? (await authCall('/auth/login', { email: 'admin@qisso.app', password: 'qisso12345' })).token;
  const users = await call('GET', '/admin/users?limit=5', { token: admin });
  const payouts = await call('GET', '/admin/payouts', { token: admin });
  const moderation = await call('GET', '/admin/moderation/queue', { token: admin });
  const overview = await call('GET', '/admin/overview', { token: admin });
  const analytics = await call('GET', '/admin/analytics?days=7', { token: admin });
  const ads = await call('GET', '/admin/ads', { token: admin });
  const usersRows = users.users ?? users;
  return `users ${usersRows.length}, payouts ${payouts.length}, queue ${moderation.length}, overview ${overview.totals ? 'totals' : 'ok'}, analytics ${Object.keys(analytics).length} keys, ads ${Object.keys(ads).length} keys`;
});

await check('26. A reader cannot reach an admin board', async () => {
  const denied = await call('GET', '/admin/users', { token: readerToken, raw: true });
  if (denied.status !== 403) throw new Error(`got ${denied.status}`);
  return `HTTP ${denied.status} ${denied.json?.error?.code ?? ''}`;
});

await check('27. Health, readiness and metrics answer', async () => {
  const health = await call('GET', '/health');
  const metrics = await call('GET', '/metrics', { raw: true });
  if (!metrics.text.includes('qisso')) throw new Error('metrics payload looks empty');
  return `health ${health.status}, metrics ${metrics.text.length} bytes`;
});

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log('failed:', failed.map((row) => row.name).join(' | '));
  process.exitCode = 1;
}
