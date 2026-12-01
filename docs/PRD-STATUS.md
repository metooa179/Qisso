# PRD status

Where each line of the [PRD](../कथा%20ऐप%20PRD%20(प्रोडक्ट%20रिक्वायरमेंट%20डॉक्यूमेंट).md) stands today.
"Code complete" means the flow is implemented on every client and covered by the API test suite. It
does not mean it has been run on a real phone against live Razorpay, Cashfree or AdMob accounts —
that is what the PRD calls "असली फ़ोन पर जाँचना बाक़ी".

## Feature table (§5)

| PRD feature | Status | Where it lives |
| --- | --- | --- |
| ईमेल-पासवर्ड लॉगिन, पाठक/लेखक भूमिका | Code complete, tested | `apps/api/src/routes/auth.ts`, `apps/web/src/pages/Auth.tsx`, `apps/mobile/app/login.tsx` |
| छह भूमिकाएँ: पाठक, लेखक, क्रिएटर, मॉडरेटर, एडमिन, सुपर एडमिन | Code complete, tested | `packages/shared/src/constants.ts` (`ROLES`, `ADMIN_CAPABILITIES`), `apps/api/src/lib/auth.ts`, `apps/api/src/routes/admin.ts`, `roles.test.ts` |
| कहानी का एडिटर, ड्राफ़्ट, अध्याय प्रकाशन | Code complete, tested | `apps/api/src/routes/stories.ts`, `chapters.ts`, `apps/web/src/pages/StoryEditor.tsx`, `apps/mobile/app/write.tsx` |
| रीडर: अक्षर का आकार, उजला/सेपिया/डार्क मोड | Code complete, tested | `apps/web/src/pages/Reader.tsx`, `apps/web/src/lib/reader-settings.ts`, `apps/mobile/app/read/[storyId]/[index].tsx`, `reader-system.test.ts` |
| लाइक, रेटिंग, कमेंट, लेखक को फ़ॉलो | Code complete, tested | `apps/api/src/routes/engagement.ts`, `social.test.ts` |
| खोज, भाषा (18) और श्रेणी (10) फ़िल्टर | Code complete, tested | `apps/api/src/services/ranking.ts`, `apps/api/src/routes/categories.ts`, `languages.test.ts`, `language-catalogue.test.ts` |
| बहुभाषी मंच: 18 भाषाएँ, ऐप की भाषा और कहानी की भाषा अलग, एडमिन नई भाषा जोड़ सके, मीरा हर भाषा में | Code complete, tested | `packages/shared/src/constants.ts` (`LANGUAGES`, `CONTENT_LANGUAGES`), `apps/api/src/routes/languages.ts`, `apps/api/src/services/languages.ts`, `apps/web/src/lib/languages.ts`, `apps/mobile/src/languages.ts`, `languages.test.ts`, `language-catalogue.test.ts` |
| विज्ञापन (AdMob) | Code complete, test units; rewarded unlock now needs the network's signed callback | `apps/api/src/modules/ads/controller.ts`, `apps/api/src/lib/admobSsv.ts`, `apps/mobile/src/ads.native.tsx`, `apps/web/src/components/AdSlot.tsx` |
| कॉइन: प्रीमियम अनलॉक, लेखक को भेंट | Code complete, tested | `apps/api/src/routes/commerce.ts`, `apps/api/src/services/coins.ts`, `monetization.test.ts` |
| कॉइन ख़रीदना (Razorpay) | Code complete, sandbox only | `apps/api/src/routes/commerce.ts`, `membership-payment.test.ts` |
| कॉइन और सदस्यता, ऐप के अंदर (Play Billing / App Store IAP) | Code complete, tested; products must be created in both consoles | `apps/api/src/routes/storeBilling.ts`, `apps/api/src/services/storeBilling.ts`, `apps/mobile/src/iap/`, `store-billing.test.ts` |
| KYC: PAN (ज़रूरी), आधार DigiLocker (वैकल्पिक) | Code complete, sandbox only | `apps/api/src/routes/authors.ts`, `platform-hardening.test.ts` |
| लेखक की कमाई निकालना (बैंक/UPI) | Code complete; disbursement rail not connected | `apps/api/src/routes/authors.ts` (`/payouts`), `adminFinance.ts` (`/admin/payouts/:id/pay`), `payout-rail.test.ts` |
| अनुवाद (एक भाषा से दूसरी में) | Code complete; provider key required | `apps/api/src/routes/stories.ts` (`/stories/:id/translate`), `translateConfigured()` |
| रीयल-टाइम चैट (सॉकेट), ऑनलाइन स्थिति, टाइपिंग, डिलीवरी/रीड टिक, एडमिन इवेंट (§41) | Code complete, tested | `apps/api/src/modules/messaging/realtimeController.ts`, `apps/api/src/lib/{realtime,auth,admin}.ts`, `apps/web/src/lib/realtime.tsx`, `apps/mobile/src/realtime.tsx`, `realtime.test.ts` |
| ऑडियो/वीडियो कॉल (WebRTC, P2P) | Code complete on web, Android, iOS and desktop; needs a TURN server in production | `apps/api/src/routes/calls.ts`, `apps/web/src/lib/call.tsx`, `apps/mobile/src/call.tsx`, `apps/mobile/src/call/engine*.ts`, `apps/desktop/src/main.cjs` |
| प्रोफ़ाइल (§7): तस्वीर, कवर, नाम, यूज़रनेम, बायो, देश, भाषा, जुड़ने की तारीख़, फ़ॉलोअर/फ़ॉलोइंग, प्रकाशित रचनाएँ, कुल पठन, लाइक, बैज, पोस्ट | Code complete, tested | `apps/api/src/routes/profiles.ts`, `apps/api/src/services/follows.ts`, `apps/web/src/pages/{Profile,AuthorProfile,EditProfile,Settings}.tsx`, `apps/mobile/app/{profile,edit-profile,settings}.tsx`, `apps/mobile/app/user/[id].tsx`, `profile-social.test.ts` |
| प्रोफ़ाइल संपादन, पब्लिक/निजी अकाउंट, फ़ॉलो/अनफ़ॉलो, ब्लॉक, रिपोर्ट | Code complete, tested | `apps/api/src/routes/profiles.ts` (`/users/:id/follow`, `/users/:id/block`, `/me/follow-requests`, `/me/blocks`), `profile-social.test.ts` |
| होम स्क्रीन (§8): फ़ीचर्ड, ट्रेंडिंग, लोकप्रिय लेखक, हाल प्रकाशित, सुझाई गई कहानियाँ, पढ़ना जारी रखें, नए अध्याय, लोकप्रिय श्रेणियाँ, भाषा चयन, प्रीमियम कहानियाँ, कम्युनिटी पोस्ट, सुझाए गए लेखक | Code complete, tested | `apps/api/src/services/home.ts`, `apps/api/src/routes/home.ts`, `apps/web/src/components/HomeDashboard.tsx`, `apps/mobile/src/HomeSections.tsx`, `home.test.ts` |
| होम फ़ीड हर पाठक के लिए निजी, एडमिन नियंत्रित फ़ीचर्ड सामग्री, स्पॉन्सर्ड लेबल | Code complete, tested | `apps/api/src/services/{home,ranking}.ts`, `POST /admin/stories/:id/sponsor`, `Story.sponsored`/`sponsorName` |
| श्रेणी सूची (§9, §10): समूहों में बँटी श्रेणियाँ, एडमिन-प्रबंधित कैटलॉग, हर शेल्फ़ का अपना पेज | Code complete, tested | `apps/api/src/services/categories.ts`, `apps/api/src/routes/categories.ts`, `apps/web/src/pages/{Discover,Category}.tsx`, `apps/mobile/app/shelves.tsx`, `category-catalogue.test.ts` |
| कहानी विवरण पेज (§11): स्थिति (जारी/पूर्ण/रुकी/बंद), कवर, शीर्षक, लेखक, सारांश, भाषा, श्रेणी, टैग, कुल पाठ, लाइक, रेटिंग, अध्याय, अंतिम अपडेट, लाइब्रेरी में जोड़ें, पढ़ना शुरू करें, साझा, फ़ॉलो, समीक्षा | Code complete, tested | `packages/shared/src/constants.ts` (`STORY_STATUS`), `apps/api/src/routes/{stories,analytics}.ts`, `apps/web/src/pages/StoryPage.tsx`, `apps/mobile/app/story/[slug].tsx`, `story-details.test.ts` |
| पढ़ने की प्रणाली (§12): पाँच पेपर, अक्षर/पंक्ति/संरेखण, बुकमार्क, भाग प्रतिक्रिया, ऑफ़लाइन शेल्फ़, पढ़ने का इतिहास, वहीं से पढ़ें | Code complete, tested | `apps/api/src/routes/reading.ts`, `apps/api/src/routes/chapters.ts`, `packages/shared/src/{constants,types,schemas,client}.ts`, `apps/web/src/{pages/Reader.tsx,pages/History.tsx,pages/Library.tsx,lib/reader-settings.ts,lib/offline.ts}`, `apps/mobile/app/read/[storyId]/[index].tsx`, `apps/mobile/src/offline.ts`, `reader-system.test.ts` |
| लेखक स्टूडियो (§13): कहानी विवरण में टैग, रिच एडिटर (बोल्ड/इटैलिक/अंडरलाइन, H2/H3, उद्धरण, संरेखण, तस्वीर), भाग सूची, भाग एडिटर, ऑटोसेभ, ड्राफ़्ट/प्रकाशन, प्रकाशन समय, कॉइन क़ीमत, संस्करण | Code complete on web and desktop; mobile writer still on the plain chapter form | `apps/api/src/services/writerStudio.ts`, `apps/api/src/routes/{stories,chapters}.ts`, `packages/shared/src/{richText,richTextHtml,types,schemas,client}.ts`, `apps/web/src/{pages/StoryEditor.tsx,pages/ChapterEditor.tsx,components/RichTextEditor.tsx,components/TagInput.tsx}`, `apps/mobile/app/write.tsx`, `writer-studio.test.ts` |
| यूज़र-चलाए समूह चैटरूम (§23): कोई भी पाठक समूह बना सके, नाम/तस्वीर/विवरण/नियम, एडमिन नियुक्ति, सदस्य जोड़ना-हटाना, आमंत्रण लिंक, टेक्स्ट और मीडिया संदेश, म्यूट/हटाना, रिपोर्ट, स्टाफ़ निलंबन | Code complete, tested | `apps/api/src/routes/{chat,moderation}.ts`, `packages/shared/src/{types,schemas,client,i18n}.ts`, `apps/web/src/pages/{Chat,GroupJoin,Feed}.tsx`, `apps/web/src/components/AdminPanels.tsx` (`GroupsPanel`), `apps/mobile/app/chat/[roomId].tsx`, `apps/mobile/app/group/[roomId].tsx`, `apps/mobile/app/chat/join/[code].tsx`, `group-chat.test.ts` |
| सूचना (§26): इनबॉक्स, श्रेणी-वार सेटिंग, पुश, कमेंट/जवाब/लाइक/फ़ॉलो/सदस्यता/भुगतान की सूचना, एडमिन ब्रॉडकास्ट, ब्राउज़र सूचना | Code complete, tested; iOS/Android push needs store credentials | `apps/api/src/services/{notify,storyFanout}.ts`, `apps/api/src/routes/notifications.ts`, `packages/shared/src/{constants,types,schemas,client,i18n,errors}.ts`, `apps/web/src/{lib/notifications.ts,pages/Notifications.tsx,pages/NotificationSettings.tsx}`, `apps/mobile/app/{notifications,notification-settings}.tsx`, `apps/mobile/src/push.ts`, `apps/desktop/src/{main,preload}.cjs`, `notification-center.test.ts` |
| लाइब्रेरी और पढ़ने का इतिहास (§27): लाइब्रेरी में कहानी सहेजना, पसंदीदा कहानियाँ, पढ़ने का इतिहास, पढ़ना जारी रखें, अपनी रीडिंग लिस्ट, कहानी हटाना, पढ़ने की प्रगति, कहानी की स्थिति और नए अध्याय | Code complete, tested | `apps/api/src/services/library.ts`, `apps/api/src/routes/{readingLists,engagement,reading}.ts`, `packages/shared/src/{constants,types,schemas,client,i18n}.ts`, `apps/web/src/pages/{Library,History,ReadingListDetail,StoryPage}.tsx`, `apps/mobile/app/{library,reading-list/[id]}.tsx`, `apps/desktop/src/main.cjs`, `reading-library.test.ts` |
| शिकायत, मॉडरेशन, कॉपीराइट हटाने की व्यवस्था | Reports and admin review done; takedown workflow still open | `apps/api/src/routes/moderation.ts`, `apps/web/src/pages/Admin.tsx` |

## Registration and sign-in (§6)

| PRD line | Status | Where it lives |
| --- | --- | --- |
| ईमेल, मोबाइल, Google, Apple से रजिस्ट्रेशन | Code complete, tested (Apple needs credentials) | `apps/api/src/routes/auth.ts`, `apps/api/src/services/oauth.ts` (`appleClientSecret`), `apple-signin.test.ts` |
| OTP से मोबाइल सत्यापन | Code complete, tested | `/auth/phone/request`, `/auth/phone/verify`; `apps/api/src/services/sms.ts` |
| ईमेल सत्यापन | Code complete, tested | `/auth/email/verify/request`, `/auth/email/verify/confirm` |
| ईमेल-पासवर्ड, मोबाइल OTP, Google, Apple से लॉगिन | Code complete, tested | Same routes; `apps/web/src/pages/Auth.tsx`, `apps/mobile/app/login.tsx` |
| सुरक्षित सेशन प्रबंधन | Code complete, tested | `apps/api/src/services/sessions.ts`, `/auth/refresh`, `/me/sessions`, `auth-sessions.test.ts` |
| पासवर्ड भूलने पर रीसेट | Code complete, tested | `/auth/password/forgot`, `/reset-password`; `apps/web/src/pages/Recovery.tsx`, `apps/mobile/app/recover.tsx` |
| OTP से अकाउंट रिकवरी | Code complete, tested | `/auth/password/forgot/otp`, `/auth/password/reset/otp` |
| लॉगिन पर रेट लिमिट, सुरक्षित हैशिंग, JWT | Code complete, tested | `apps/api/src/routes/auth.ts` (`authLimit`), `apps/api/src/lib/crypto.ts` (scrypt, HS256) |

**Sessions in one paragraph.** Every sign-in writes an `AuthSession` row for the device that asked
(the client sends `x-device-id` and `x-device-name`), returns a short-lived JWT bound to that row
(`sid` claim) and a long-lived refresh token stored only as a hash. A refresh rotates the token; a
second use of a spent token is treated as theft and the whole session is revoked. Because the JWT
carries `sid`, "sign out this device" takes effect immediately instead of waiting for expiry. A
sign-in from a device the account has never used raises an in-app notice and an email.

## Roles (§3)

Each row below is the role as the PRD describes it, and what the code actually grants.

| Role | PRD says | Today |
| --- | --- | --- |
| Reader | पढ़ना, लाइक, कमेंट, शेयर, सेव, फ़ॉलो, प्रीमियम अध्याय, कॉइन और सदस्यता | Everything listed. A reader who publishes a first story is promoted to writer, which is what opens the money routes. |
| Writer | कहानी लिखना, अध्याय प्रकाशित करना, मुफ़्त/पेड अध्याय, कमाई, earnings और analytics | Everything listed; `/payouts` and `/analytics` are writer-only. Disbursement still needs a bank rail. |
| Creator | सोशल पोस्ट, फ़ॉलोअर से बातचीत, समुदाय और चैटरूम चलाना | Owns community rooms: create, rename, see the member list, delete any message in the room, close it. Social posts and direct chat stay open to every signed-in user. |
| Moderator | रिपोर्ट देखना, सामग्री की समीक्षा, ज़रूरत पर छिपाना या हटाना | Reports, comment hide/restore, story review queue, archive. Cannot touch payouts, bank accounts or roles. |
| Admin | उपयोगकर्ता, कहानियाँ, विज्ञापन, भुगतान, प्लेटफ़ॉर्म सेटिंग | All of it, including `/admin/system`. **Cannot** change roles any more — that moved to Super Admin. |
| Super Admin | सभी अनुमतियाँ, एडमिन भूमिकाएँ और सिस्टम कॉन्फ़िगरेशन | Passes every role gate, holds the `ROLES` capability (`GET /admin/roles`, `PATCH /admin/users/:id` role), and cannot demote the last remaining Super Admin. Bootstrap with `SUPER_ADMIN_EMAILS`. |

## PRD rows that moved since v0.1

The PRD was written before this repository existed in its current shape. Four items it lists as
"बाक़ी" now have code:

1. **लेखक को भुगतान** — payout requests, bank/UPI accounts, name-match checks, TDS at 10% and 20%
   without a verified PAN, and an admin release endpoint with a UTR. What is missing is the bank
   API that actually moves money; `/admin/payouts/:id/pay` stops at `PROCESSING` until a rail and a
   reference are supplied.
2. **अनुवाद** — story and chapter translation, stored so readers never wait on the provider. Needs a
   provider key (`translateConfigured()` reports whether one is set).
3. **एडमिन पन्ना** — moderation queue, user 360, wallet corrections, audit trail, ad manager.
4. **शिकायत** — reader reports with reasons, admin triage, audit entries.

## Coin wallet ledger (§15)

Every coin movement in the product is one row in `CoinTransaction`, written by
`apps/api/src/services/coins.ts` in the same database transaction that moves the balance. A caller
states an intent — spend, credit, correction, campaign bonus — and never writes `Wallet.coinBalance`
itself, so a balance without a matching row is not representable.

- **Row shape.** Unique id, `userId`, signed `delta`, `type` (`PURCHASE`, `UNLOCK`, `GIFT`,
  `PROMO_BONUS`, `REFUND`, `ADMIN_ADJUSTMENT`, `PAYOUT`), `balanceAfter`, `reference` (order id,
  chapter id, story id or the correction's reason) and `createdAt`.
- **Review.** Support can read any row with what it points at (`GET /admin/wallet/transactions/:id`
  returns the order, unlock or gift plus the five rows either side); finance records a verdict on it
  (`OK` / `SUSPICIOUS`) with a note. The verdict is audited and the row itself is never edited —
  a wrong balance is fixed with a new `ADMIN_ADJUSTMENT` row, so history keeps its own mistakes.
- **Idempotency.** Every entry carries a unique `idempotencyKey`; replaying it returns the original
  row and moves nothing. Purchases key on `provider:paymentId`, unlocks on `user:chapter`, gifts on
  the key the client generates per gift sheet, and admin corrections on the key the panel sends.
- **Where readers see it.** `GET /wallet/transactions` is paged by cursor and filtered by type on the
  server; the web coins page and the mobile coins screen show the id, the movement, the balance after
  it and any review verdict. Expiry policy comes from `WalletSnapshot.expiryPolicy`.
- **Tests.** `apps/api/test/coin-wallet.test.ts` — balance never drifts from the ledger, a repeated
  tap charges once, a spend the balance cannot cover writes nothing, replays apply once, and the
  admin list/detail/review path works with SUPPORT reading and FINANCE deciding.

## Payment system (§16)

`apps/api/src/services/payments.ts` is the single place that answers "how does this buyer pay".
Nothing in a client picks a rail, and nothing in a route writes a payment status by hand.

- **Methods follow country and device.** `GET /payments/methods?country=&platform=` returns the rail,
  the methods and whether checkout can open at all. India is Razorpay with UPI, cards, netbanking and
  wallets; every other country uses `PAYMENT_INTL_PROVIDER` (`stripe` or `paddle`) and falls back to
  Razorpay, with `fallback: true` in the response, when that rail has no adapter or key. The native
  apps get `provider: "store"` and `storeRequired: true` — Play and the App Store rules for digital
  goods — and `POST /payments/orders` refuses a gateway order for those platforms with
  `store_billing_required`.
- **Order states are a real path, not a label.** `CREATED → PENDING` when the checkout sheet opens
  (`POST /payments/orders/:id/pending`), `→ PAID` only from a verified payment (signature check or
  receipt verification), `→ FAILED` from a declined attempt the client reports or a signed
  `payment.failed` webhook, and `PAID → REFUNDING → REFUNDED`. A paid order is never downgraded by a
  late failure report, because the rail's confirmation and the browser's error can race.
- **Card data never reaches us.** `PaymentOrder` has no card column and the order schema strips
  unknown fields; the rail's own PCI-DSS page collects the card. `payment-system.test.ts` asserts both.
- **Refunds.** A buyer asks once per order inside a 7-day window (`POST /payments/orders/:id/refund`);
  finance sees the queue on `/admin` → भुगतान, approves or rejects with a note, and an approval runs
  the same claim-and-clawback path as a direct admin refund. The rail call carries an idempotency key
  per payment, coins are clawed back never below zero, and the shortfall is reported rather than
  hidden.
- **Finance view.** `GET /admin/payments/report` gives collected, refunded, net, failure rate and open
  requests, split by provider, method and day. The list filters by status, rail, refund state, buyer
  and date range, and each row shows the failure reason or the refund request.
- **Tests.** `apps/api/test/payment-system.test.ts` (18) — routing by country and platform, the
  store-only refusal, pending/failure transitions, the webhook failure branch, the request → approve
  and request → reject flows, the report totals, and the "no card data" guarantee.

## User-run groups (§23)

A group is a chatroom a reader opens themselves. Nothing about it needs a creator role: the person
who opens it becomes its `OWNER`, and the server records that in `ChatMember.role` rather than in
`ChatRoom`.

- **The room.** Name (3-60 characters), photo, description and rules are stored on `ChatRoom`
  (`avatarUrl`, `description`, `rules`). Anyone may open one; the owner and the admins the owner
  appoints keep it presentable, and only the owner can switch the invite link off or rotate it.
- **Who gets in.** Joining happens through `/chat/join/:code`. The join screen reads
  `GET /chat/invites/:code` — name, rules, member count, owner — and only the join button needs a
  session. A non-member sees the room's name, rules and member count but no messages (`canRead:
  false`, `403 not_a_member` on the thread), so an invite link is the only door. The old
  `/chat/rooms/:id/join` answers `403 invite_required` for groups.
- **Roles inside.** `MEMBER` → `ADMIN` → `OWNER`. Only the owner promotes or demotes; an admin
  answers to the owner, so an admin can neither remove nor mute another admin, and nobody can remove
  or mute the owner. Removing a member closes their door but leaves the room and its history intact.
- **Moderation.** A mute lasts 1 hour, 24 hours or 7 days (`mutedUntil`), and a muted member reads
  but cannot post (`403 muted`). Any group admin can delete a message; the row stays as a tombstone.
  A member reports the group itself (`POST /chat/rooms/:id/report`), once per open report.
- **Messages.** Text and media share one thread: `mediaUrl` + `mediaType` on `ChatMessage`, with the
  URL restricted to the upload path so a message cannot point at another host.
- **Staff.** `GET /admin/groups` lists groups with their owner, member count, message count and open
  reports; `POST /admin/groups/:id/action` suspends (`status: SUSPENDED`, a reason shown to members)
  or reinstates. Suspension stops new messages and new joins but keeps the whole history readable,
  and resolving a group report with "hide target" suspends the group with the moderator's note.

## Library and reading lists (§27)

The library answers one question — where was I — and the reading lists answer another: what did I
mean to read. They are separate tables on purpose, because a story can sit on a shelf without ever
being opened.

- **Continue reading** is `ReadProgress`, one row per reader per story. `GET /me/library` decorates
  each row with `percent`, the newest published chapter and `newChapters` (published chapters after
  the resume point), so a card can show progress and freshness without a second request.
- **Removing from the library** deletes only the progress row. The reading history and the
  favourite stay, so a mistaken tap loses nothing.
- **History** is `ReadingHistory`, one row per chapter opened. `DELETE /me/history/:chapterId`
  forgets one, `DELETE /me/history` clears the lot — both scoped to the caller.
- **Reading lists** are `ReadingList` + `ReadingListItem` (unique per list and story, cascade on
  delete). A list shows its items with the same progress facts as the library; a story that was
  never opened reports `lastChapter: null` and `percent: 0`.
- **Limits** live in `READING_LIST_LIMITS`: 40 lists, 200 stories per list, 60-character name,
  200-character description. Draft stories cannot be added.

## Reader dashboard (§55)

One screen, one request: `GET /me/dashboard` returns the eleven sections the reader dashboard
needs — continue reading, library, favourites, history, purchased chapters, wallet, coins,
subscription, notifications, following writers and recommendations. Each section is built by the
service that owns it, in parallel, and keeps that endpoint's row shape, so a "see all" link goes to
the screen that already exists rather than to a second copy of the query. `?sections=` narrows the
work to what a small screen draws, and the answer names the rest in `omitted`.

Web (`/me`, in the top nav) and mobile (`/dashboard`, from the profile menu) draw the same payload;
the desktop app is the web build, so it inherits the screen. Favourites are the reader's likes, and
the recommendation section reads the ranked rails, which already exclude stories in progress.

## Admin analytics board (§56)

`GET /admin/overview` is the first screen an admin opens, and it now answers all fifteen §56
numbers at once: registered users, active users, new writers, published stories, published
chapters, total reads, coin sales, premium revenue, subscription revenue, ad revenue, writer
earnings, pending payouts, pending reports, AI usage and platform health. One response means every
card was read at the same instant, and the transaction-cost of the board is one `Promise.all` rather
than fifteen round trips.

Most numbers are lifetime totals, and the ones that are not say so: `users.activeDay`,
`users.activeMonth`, `users.newWriters`, `payouts.*`, `moderation.openReports` and `health`. `?days=`
moves only the "new"/"active" half, capped by `ADMIN_OVERVIEW_DAYS`, and the window comes back in
`range`.

Platform health is a verdict with its reasons attached — `ok`, `degraded` or `down` from the
database ping, failed or stale jobs and `CRITICAL` security events in the last 24 hours — so a red
card is actionable without opening the jobs screen. It shares `/health`'s integration flags and the
analytics board's definition of "active", so no two screens can disagree.

The web control room draws the board in the Overview tab: a health card, then Reach, Content, Money
and Operations, each tile linking to the screen that can act on it. The desktop app is the same
build.

## Notifications (§26)

One table, one writer, one switch per category. `notify()` is the only function that creates a
notification: producers call it and forget it, because a bell that fails must never break the like
or the payment the reader actually asked for.

- **Types** live in `NOTIFICATION_TYPES`; `NOTIFICATION_TYPE_CATEGORY` maps each one to one of the
  thirteen switches a reader can turn off (`follow`, `like`, `comment`, `reply`, `message`,
  `chapter`, `story`, `premium`, `payment`, `payout`, `subscription`, `system`, `announcement`).
- **Copy is keys, not sentences.** A row stores `titleKey`/`bodyKey` plus `params`, so the same row
  reads in Hindi or English depending on the reader. Admin announcements are the exception: they
  are typed by a person and stored as text.
- **Preferences** are one `NotificationPreference` row per account: per-category `inApp` and `push`
  switches plus a master `pushEnabled` and `emailEnabled`. No row means everything is on. The PATCH
  is channel-wise partial, so moving one switch never resets the other.
- **Delivery**: the row is written first, then `realtime.broadcast` rings the socket
  (`notification.new`) and `sendPush` goes to Expo. A muted category writes no row at all, which is
  what makes the inbox honest; muting only push still fills the inbox.
- **Replies**: a comment or post comment may carry `parentId`. The parent's author gets
  `COMMENT_REPLY` and the story/post author does not get a second bell for the same reply. A
  `parentId` from another story is treated as a fresh thread rather than pinging a stranger.
- **Fan-out**: `storyFanout.ts` rings every accepted follower on a new chapter or a story that
  leaves draft. It is wrapped so a lookup failure cannot surface as an unhandled rejection.
- **Clients**: the web and desktop bell polls `/notifications/summary`, mirrors the number onto the
  Electron dock badge, and raises a browser `Notification` when the tab is hidden. The mobile app
  registers an Expo token on sign-in, unregisters on sign-out, and shows a banner for a push that
  arrives while the app is open. Every client has an inbox with category chips, an unread filter and
  a settings screen with the same switches.
- **Admin**: `/admin` → सूचना sends a campaign to a segment, previews the reach before sending, and
  records how many inboxes and how many devices it reached.

## Beyond the PRD

The PRD describes a mobile-only product. This repository also ships:

- **Web app** (`apps/web`) with the full writer and reader flows, used by the desktop shell.
- **Desktop app** (`apps/desktop`) — Electron wrapper around the same web bundle.
- **Ad Manager** — seven placements, per-placement formats and cadence, per-story writer switches,
  rewarded unlock, app-open ads, network revenue import, writer earnings split.
- **Qisso Premium** — paid membership with an ad-free session and a writer badge.
- **Public profiles, "For you" feed, chat and support bot** — see `docs/API.md`.
- **Realtime messaging and calling** — a WebSocket hub pushes new messages, typing-free presence
  and call signals, so the chat no longer waits on an eight-second poll. Voice and video calls are
  peer-to-peer WebRTC: the server only introduces the two sides, relays session descriptions and
  ICE candidates, and keeps a metadata row (`CallSession`) for history and moderation. Audio and
  video never reach our storage. Moderation can see live calls and cut one, with a reason, from
  `/admin` → कॉल.

## Technical architecture (§37)

§37 asks for a hybrid architecture: one deployable backend that can be split into services later,
plus clients that share a contract. That shape was already in place; this section is what was added
to make the seams real.

| §37 asks for | Status | Where it lives |
| --- | --- | --- |
| Modular monolith that can be split | In place — routes/services/lib, no module reaches into another's tables | `apps/api/src`, `docs/ARCHITECTURE.md` |
| Postgres, Redis, S3, job queue, WebSocket, WebRTC, OpenSearch | All wired; Redis, S3, the separate worker and OpenSearch are opt-in by env | `lib/{cache,storage,jobs,realtime,realtimeBus,search}.ts`, `docker-compose.prod.yml` |
| API versioning | `/v1` prefix on every endpoint; bare paths still answer with `Deprecation` and `Link` headers | `src/lib/versioning.ts`, `src/app.ts` |
| Durable background work | `Job` table, compare-and-set claim, backoff retries, lease recovery; admin tab "क़तार" shows depth and lets staff requeue a failure | `src/services/jobs.ts`, `src/routes/adminJobs.ts`, `apps/web/src/components/JobsPanel.tsx`, `prisma/schema.prisma` |
| Metrics and logging | Prometheus text on `/metrics` (route-labelled counters and histograms, queue and socket gauges), NDJSON log shipping | `src/lib/metrics.ts`, `src/lib/logger.ts`, `src/app.ts` |
| Docker and CI/CD | CI already ran; a tagged release now builds images, deploys over SSH and health-checks | `.github/workflows/{ci,release}.yml`, `docker-compose.prod.yml` |
| Backup and DR | Nightly dump script, documented restore, RPO/RTO and drills | `scripts/{backup,restore}.sh`, `docs/DISASTER-RECOVERY.md` |

Deliberate gaps: nothing is split into separate services yet (the PRD says "separable", not
"separated"), OpenSearch stays optional behind the existing search service, and the queue is
database-backed rather than Kafka/BullMQ — one table, no extra moving part, and it already gives
at-least-once delivery with retries.

## Module layout (§37, follow-up)

The API's HTTP surface moved from flat `src/routes/*.ts` files into `src/modules/<domain>/`, one
folder per domain. Nothing changed on the wire: every path, payload and status code is the same,
and the 611-test suite is what proves it.

| What changed | Before | Now |
| --- | --- | --- |
| Route files | `src/routes/*.ts`, some 900+ lines | `src/modules/<domain>/controller.ts`, one per domain |
| Oversized controllers | chapters (880 lines), engagement (270) | chapters + `writer-studio`, social + `comments`, coins (gifts, packs, unlocks) |
| Shared helpers | copied between route files | `modules/<domain>/service.ts` (`requireOwnedChapter`, `suspendGroup`, `walletView`) |
| Mounting | 43 imports and 43 `app.register` calls in `app.ts` | `modules/registry.ts` + one loop in `app.ts` |
| Guard against drift | none | `test/modules.test.ts`: every folder with a controller must be in the registry |

`lib/db.ts` now owns `isUniqueViolation`, the P2002 predicate three modules were importing from
each other.

## API design (§40)

| PRD line | Where it lives |
| --- | --- |
| Versioning under `/api/v1` | `lib/versioning.ts` strips `/api/v1`, `/v1` or nothing; the bare path answers `Deprecation` + `Link` |
| Auth, User, Profile, Story, Chapter, Reading, Writing, Social, Comment, Messaging, Chatroom, Calling, Wallet, Payment, Subscription, Earning, Payout, Ads config, Meera AI, Notification, Admin, Analytics APIs | one module each under `src/modules/`, listed in `modules/registry.ts` |
| OpenAPI/Swagger documentation | `GET /openapi.json` (OpenAPI 3.1) and `GET /docs`, both generated at boot from the live route table |
| Auth on every protected API | `PUBLIC_ROUTES` is the only allowlist; `test/api-contract.test.ts` probes all 300+ routes without a token and fails on anything that answers |

Two things had to change to make that true. The prefix was `/v1` — the PRD spells `/api/v1`, so that
is now canonical and `/v1` stays as an alias. And a handful of handlers validated the body before
authenticating (`/admin/users/:id`, `/admin/users/:id/verify`, `/admin/categories`, `/admin/languages`,
`/chapters/:id/schedule`, `/chapters/:id/feedback`, `/auth/logout`), so an anonymous caller got a
`400` describing the payload, and `/admin/users/:id/verify` crashed with a `500` because it built a
capability from the body before there was a caller. All of them now authenticate first.

`/docs` is deliberately dependency-free — no CDN, inline CSS and JS — because the desktop build runs
offline and a docs page that needs the internet is a docs page nobody opens on a plane.

## Real-time system (§41)

| PRD line | Where it lives |
| --- | --- |
| WebSocket for private and group messaging | `modules/messaging/realtimeController.ts` (upgrade), `lib/realtime.ts` (`RealtimeHub`); `message.new` reaches every member's open sockets |
| Typing indicators | `POST /chat/rooms/:id/typing` → `chat.typing`; web `pages/Chat.tsx`, mobile `app/chat/[roomId].tsx` throttle to one call per four seconds |
| Online status | `GET /realtime/online?ids=`, gated to people the caller already has a direct thread with |
| Message delivery events | `chat.delivered` (a socket of theirs was open) and `chat.read` (they opened the room); ticks in both chat screens |
| Call signalling | `call.signal` / `call.ended` from `modules/calling/controller.ts`, consumed by `web/src/lib/call.tsx` and `mobile/src/call.tsx` |
| Live notifications | `notification.new` published by `notifications/service.ts` |
| Real-time admin events | `broadcastToStaff()` in `lib/admin.ts`; `admin.report` refreshes `ReportsPanel` without a reload |
| WebSocket authentication | 60-second `realtime`-scoped ticket from `POST /realtime/ticket`; `userFromToken(token, 'realtime')` |
| Unauthorized connections blocked | close `4401` for a missing, expired or foreign ticket, a revoked session, a suspended or deleted account |
| Rate limiting | 30 frames per 10 seconds per socket, then close `4429`; typing has its own 120/minute REST limit |
| Reconnection handling | client reconnects with a fresh ticket; `ready` carries `serverTime` and both chat screens refetch the open room |

The ticket and the bearer token are deliberately not interchangeable, and that is now enforced in
both directions: a leaked socket URL (query strings land in proxy logs) cannot read the API, and a
full session token cannot be parked in a URL.

## Push notification infrastructure (§42)

| PRD line | Where it lives |
| --- | --- |
| Android के लिए FCM | `modules/notifications/pushProviders/fcm.ts` — HTTP v1, OAuth2 from the service account, token cached until 30s before expiry |
| iOS के लिए APNs | `pushProviders/apns.ts` — ES256 provider token (cached 50 min, Apple refuses churn), HTTP/2 stream per device |
| Web Push जहाँ समर्थित हो | `pushProviders/webpush.ts` (VAPID + RFC 8291 `aes128gcm`), `apps/web/public/push-sw.js`, `apps/web/src/lib/web-push.ts`, toggle in `pages/NotificationSettings.tsx` |
| Device token management | `PushToken` rows keyed by token; `POST /notifications/push-token` upserts, `GET /notifications/devices` lists with a 4-character suffix, `DELETE /notifications/devices/:id` cuts one device off |
| Invalid tokens remove | `providerFor` + provider verdicts; a `PRUNED` receipt is written before the row is deleted |
| Notification delivery logs | `PushDelivery` (`SENT`/`FAILED`/`PRUNED`/`SKIPPED`, status code, provider error); `GET /admin/push/deliveries`, `GET /admin/push/overview`, web `PushPanel` (tab `push`) |
| Notification preferences | `sendPush` reads `pushEnabled` and the category's `push` switch itself; a suppressed send is logged as `SKIPPED / preferences_off` |

The mobile app registers its **native** token (`getDevicePushTokenAsync`) so the server can talk to FCM
and APNs directly, and falls back to an Expo token for builds without those credentials. Web Push is
offered only when `GET /notifications/push/config` says the VAPID pair exists, because a browser cannot
subscribe without the public key.

## Security (§43)

| PRD line | Where it lives |
| --- | --- |
| HTTPS अनिवार्य | `lib/security.ts` — `FORCE_HTTPS` 308-redirects reads, refuses plaintext writes with `403 https_required`, adds HSTS; `apps/web/nginx.conf` does the same for the static app |
| Password Hashing | `lib/crypto.ts` scrypt with a per-password salt and the cost parameters stored alongside the digest |
| JWT और Refresh Token Security | HS256 tokens carry `sv` (session version) and `sid`; `modules/auth/sessions.ts` rotates on every refresh and revokes the device when a rotated token is presented again |
| Role-Based Authorization | `lib/auth.ts` `requireRole` plus `lib/admin.ts` `requireCapability` over the least-privilege `ADMIN_CAPABILITIES` map |
| API Rate Limiting | global 600/min, per-route `authLimit(...)` on login, OTP, refresh and password routes; each 429 writes a `RATE_LIMITED` event |
| Input Validation | every handler starts with `parse(schema, body)` from `lib/http.ts`; the schemas live in `packages/shared` and are the same ones the clients use |
| SQL Injection Protection | Prisma only; the two raw statements are tagged templates (`SELECT 1`) with nothing interpolated |
| XSS Protection | escaped HTML generation in `packages/shared/src/richTextHtml.ts`, `isSafeImageUrl` allowlist for chapter images, CSP on every response, `nosniff` + `sandbox` on served uploads |
| CSRF Protection | no cookie session to ride (bearer tokens); writes with a foreign `Origin` get `403 origin_rejected` as defence in depth |
| File Upload Validation | magic-byte sniffing, extension allowlist, per-kind byte caps in `modules/settings/uploadsController.ts` |
| Malware Scanning | `lib/malwareScan.ts` — set `MALWARE_SCANNER=http` and `MALWARE_SCANNER_URL`; a positive verdict rejects with `malware_detected`, an unreachable scanner rejects with `upload_unscannable` |
| Sensitive Data Encryption | AES-256-GCM `encrypt`/`decrypt` for TOTP secrets, KYC and bank details; PAN stored as a peppered HMAC, never in the clear |
| Payment Webhook Signature | HMAC-SHA256 over the raw body with a constant-time compare; a bad signature is a `CRITICAL` security event |
| Admin MFA | TOTP (`lib/totp.ts`) with replay-burned steps; `REQUIRE_ADMIN_MFA` makes privileged routes answer `403 mfa_enrolment_required` until the account enrols; web Settings carries the enrolment card |
| Security Audit Logs | `SecurityEvent` (kind, severity, ip, user agent, metadata) written by the auth, webhook, upload, rate-limit and capability paths; `GET /admin/security/events` and the admin `security` tab |
| Secrets | environment variables, or `<NAME>_FILE` for a mounted secret; `secret()` refuses placeholder values in production, including the Razorpay webhook secret |

Two judgement calls worth recording. The origin check is deliberately narrow: native apps send no
`Origin`, so requiring one would break iOS and Android, and the webhook is exempt because its HMAC is
stronger proof than any header. And `MALWARE_SCANNER` defaults to `none` rather than failing closed in
production, because an unconfigured scanner would reject every upload — a worse outcome than the risk
it guards against. Once a scanner URL is set, an unreachable scanner *is* a rejection.

## Rewarded ads: who proves the ad ran (§31)

Until now the rewarded path trusted the client: the app said the video finished and the server
opened the chapter. Anyone with a debugger could say it too.

The unlock is now a two-step claim verified by the ad network.

1. `POST /ads/reward/claim` returns a `nonce` after the same eligibility checks the paywall uses
   (placement on, writer allows rewarded ads, reader not ad-free, chapter still locked, fewer than
   three claims already open, and the day's *confirmed* grants below the cap — a failed ad costs
   nothing).
2. The app hands that nonce to AdMob as `customData` on the rewarded request.
3. AdMob calls `GET /ads/ssv?...&signature=…`. `lib/admobSsv.ts` rebuilds the signed string from
   the raw query, verifies the ECDSA signature with the network's published key, then checks the
   claim: known nonce, same user, inside the claim window, transaction not already used.
4. Only a valid callback writes the `Unlock` row (plus the impression). The app's follow-up
   `POST /chapters/:id/unlock/ad` then simply reads that row back.

Rejections are security events (`AD_SSV_REJECTED`) so a spike of forged callbacks shows up in
`/admin/security/events`. Nothing is granted twice: the transaction id is unique and the transaction
write is the only path to the unlock.

`ADMOB_SSV_REQUIRED` (on by default in production) closes the old path entirely: without a verified
callback the client's claim answers `409 ad_verification_pending`. Turn it off only where the
verifier keys cannot be mirrored, and know that the daily cap is then the sole defence. Web and
desktop have no rewarded network, so the app hides that button there instead of pretending
(`useRewardedAd().available`).

## Meera's transcript (§26)

`POST /support/chat` saves each exchange for a signed-in reader (`MeeraTurn`); `GET /support/history`
replays it oldest-first and `DELETE /support/history` clears it. Both clients reopen the panel with
the saved thread, so a reader who asked about a refund yesterday does not have to explain it again.
Anonymous chats are answered but never stored, and one reader can never read another's thread.

## Store billing (§4.1, §4.2)

The native apps no longer send readers to Razorpay. `GET /payments/store` names the product id for
every coin pack and membership month; the app opens the store sheet, and `POST /payments/store/verify`
checks the receipt against Google Play or the App Store before any coin moves. The store's transaction
id is the order's provider id, so a replayed receipt credits once and a receipt from another account
is refused. Android purchases are consumed after crediting, which is what lets the same pack be bought
again. Web and desktop keep Razorpay, where both stores allow it.

## Still open before launch

| Item | Why it blocks |
| --- | --- |
| Real payout rail (bank/UPI disbursement) | Writers cannot be paid |
| Store products in Play Console and App Store Connect | The server verifies receipts, but the products (`qisso.coins.*`, `qisso.membership.*`) must exist in both consoles before review; see `docs/PLATFORMS.md` §7 |
| FCM service account, APNs `.p8` key and VAPID pair | The code sends through all three, but each needs its credentials in the deployment env before a real phone buzzes; `docs/API.md` §42 lists the variables |
| Production AdMob app and unit ids, and the SSV verifier keys | Currently test ids and Google's sample key endpoint; `docs/PLATFORMS.md` §3 |
| Privacy policy, terms, grievance officer (IT Rules 2021) | Required to publish in India |
| Device testing on real phones | Nothing has been through a physical iOS/Android run yet |
| Mobile writer studio (PRD §13) | The rich editor, tags, chapter list and per-chapter publishing are web/desktop only; `apps/mobile/app/write.tsx` still creates a chapter from a plain text box |
| A real malware scanner behind `MALWARE_SCANNER_URL` | The seam and fail-closed behaviour exist; no ClamAV/VirusTotal endpoint is deployed, so uploads are signature-checked only |
| Content moderation staffing | Reports queue exists, people do not |
| TURN server for calls | Without one, calls fail on symmetric NATs and most mobile data networks |
| Call safety staffing | The admin log and force-end exist; nobody is watching them |
