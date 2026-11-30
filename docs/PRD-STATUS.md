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
| विज्ञापन (AdMob) | Code complete, test units | `apps/api/src/routes/ads.ts`, `apps/mobile/src/ads.native.tsx`, `apps/web/src/components/AdSlot.tsx` |
| कॉइन: प्रीमियम अनलॉक, लेखक को भेंट | Code complete, tested | `apps/api/src/routes/commerce.ts`, `monetization.test.ts` |
| कॉइन ख़रीदना (Razorpay) | Code complete, sandbox only | `apps/api/src/routes/commerce.ts`, `membership-payment.test.ts` |
| कॉइन और सदस्यता, ऐप के अंदर (Play Billing / App Store IAP) | Code complete, tested; products must be created in both consoles | `apps/api/src/routes/storeBilling.ts`, `apps/api/src/services/storeBilling.ts`, `apps/mobile/src/iap/`, `store-billing.test.ts` |
| KYC: PAN (ज़रूरी), आधार DigiLocker (वैकल्पिक) | Code complete, sandbox only | `apps/api/src/routes/authors.ts`, `platform-hardening.test.ts` |
| लेखक की कमाई निकालना (बैंक/UPI) | Code complete; disbursement rail not connected | `apps/api/src/routes/authors.ts` (`/payouts`), `adminFinance.ts` (`/admin/payouts/:id/pay`), `payout-rail.test.ts` |
| अनुवाद (एक भाषा से दूसरी में) | Code complete; provider key required | `apps/api/src/routes/stories.ts` (`/stories/:id/translate`), `translateConfigured()` |
| रीयल-टाइम चैट (सॉकेट), ऑनलाइन स्थिति | Code complete, tested | `apps/api/src/routes/realtime.ts`, `apps/api/src/lib/realtime.ts`, `apps/web/src/lib/realtime.tsx`, `apps/mobile/src/realtime.tsx` |
| ऑडियो/वीडियो कॉल (WebRTC, P2P) | Code complete on web, Android, iOS and desktop; needs a TURN server in production | `apps/api/src/routes/calls.ts`, `apps/web/src/lib/call.tsx`, `apps/mobile/src/call.tsx`, `apps/mobile/src/call/engine*.ts`, `apps/desktop/src/main.cjs` |
| प्रोफ़ाइल (§7): तस्वीर, कवर, नाम, यूज़रनेम, बायो, देश, भाषा, जुड़ने की तारीख़, फ़ॉलोअर/फ़ॉलोइंग, प्रकाशित रचनाएँ, कुल पठन, लाइक, बैज, पोस्ट | Code complete, tested | `apps/api/src/routes/profiles.ts`, `apps/api/src/services/follows.ts`, `apps/web/src/pages/{Profile,AuthorProfile,EditProfile,Settings}.tsx`, `apps/mobile/app/{profile,edit-profile,settings}.tsx`, `apps/mobile/app/user/[id].tsx`, `profile-social.test.ts` |
| प्रोफ़ाइल संपादन, पब्लिक/निजी अकाउंट, फ़ॉलो/अनफ़ॉलो, ब्लॉक, रिपोर्ट | Code complete, tested | `apps/api/src/routes/profiles.ts` (`/users/:id/follow`, `/users/:id/block`, `/me/follow-requests`, `/me/blocks`), `profile-social.test.ts` |
| होम स्क्रीन (§8): फ़ीचर्ड, ट्रेंडिंग, लोकप्रिय लेखक, हाल प्रकाशित, सुझाई गई कहानियाँ, पढ़ना जारी रखें, नए अध्याय, लोकप्रिय श्रेणियाँ, भाषा चयन, प्रीमियम कहानियाँ, कम्युनिटी पोस्ट, सुझाए गए लेखक | Code complete, tested | `apps/api/src/services/home.ts`, `apps/api/src/routes/home.ts`, `apps/web/src/components/HomeDashboard.tsx`, `apps/mobile/src/HomeSections.tsx`, `home.test.ts` |
| होम फ़ीड हर पाठक के लिए निजी, एडमिन नियंत्रित फ़ीचर्ड सामग्री, स्पॉन्सर्ड लेबल | Code complete, tested | `apps/api/src/services/{home,ranking}.ts`, `POST /admin/stories/:id/sponsor`, `Story.sponsored`/`sponsorName` |
| श्रेणी सूची (§9, §10): समूहों में बँटी श्रेणियाँ, एडमिन-प्रबंधित कैटलॉग, हर शेल्फ़ का अपना पेज | Code complete, tested | `apps/api/src/services/categories.ts`, `apps/api/src/routes/categories.ts`, `apps/web/src/pages/{Discover,Category}.tsx`, `apps/mobile/app/shelves.tsx`, `category-catalogue.test.ts` |
| कहानी विवरण पेज (§11): स्थिति (जारी/पूर्ण/रुकी/बंद), कवर, शीर्षक, लेखक, सारांश, भाषा, श्रेणी, टैग, कुल पाठ, लाइक, रेटिंग, अध्याय, अंतिम अपडेट, लाइब्रेरी में जोड़ें, पढ़ना शुरू करें, साझा, फ़ॉलो, समीक्षा | Code complete, tested | `packages/shared/src/constants.ts` (`STORY_STATUS`), `apps/api/src/routes/{stories,analytics}.ts`, `apps/web/src/pages/StoryPage.tsx`, `apps/mobile/app/story/[slug].tsx`, `story-details.test.ts` |
| पढ़ने की प्रणाली (§12): पाँच पेपर, अक्षर/पंक्ति/संरेखण, बुकमार्क, भाग प्रतिक्रिया, ऑफ़लाइन शेल्फ़, पढ़ने का इतिहास, वहीं से पढ़ें | Code complete, tested | `apps/api/src/routes/reading.ts`, `apps/api/src/routes/chapters.ts`, `packages/shared/src/{constants,types,schemas,client}.ts`, `apps/web/src/{pages/Reader.tsx,pages/History.tsx,pages/Library.tsx,lib/reader-settings.ts,lib/offline.ts}`, `apps/mobile/app/read/[storyId]/[index].tsx`, `apps/mobile/src/offline.ts`, `reader-system.test.ts` |
| लेखक स्टूडियो (§13): कहानी विवरण में टैग, रिच एडिटर (बोल्ड/इटैलिक/अंडरलाइन, H2/H3, उद्धरण, संरेखण, तस्वीर), भाग सूची, भाग एडिटर, ऑटोसेभ, ड्राफ़्ट/प्रकाशन, प्रकाशन समय, कॉइन क़ीमत, संस्करण | Code complete on web and desktop; mobile writer still on the plain chapter form | `apps/api/src/services/writerStudio.ts`, `apps/api/src/routes/{stories,chapters}.ts`, `packages/shared/src/{richText,richTextHtml,types,schemas,client}.ts`, `apps/web/src/{pages/StoryEditor.tsx,pages/ChapterEditor.tsx,components/RichTextEditor.tsx,components/TagInput.tsx}`, `apps/mobile/app/write.tsx`, `writer-studio.test.ts` |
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
| Production AdMob app and unit ids | Currently test ids; `docs/PLATFORMS.md` §3 |
| Privacy policy, terms, grievance officer (IT Rules 2021) | Required to publish in India |
| Device testing on real phones | Nothing has been through a physical iOS/Android run yet |
| Mobile writer studio (PRD §13) | The rich editor, tags, chapter list and per-chapter publishing are web/desktop only; `apps/mobile/app/write.tsx` still creates a chapter from a plain text box |
| Content moderation staffing | Reports queue exists, people do not |
| TURN server for calls | Without one, calls fail on symmetric NATs and most mobile data networks |
| Call safety staffing | The admin log and force-end exist; nobody is watching them |
