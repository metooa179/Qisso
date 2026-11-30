import { CHAPTER_ACCESS, COIN_PACKS } from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import { encrypt, hashPassword } from '../src/lib/crypto.js';
import { ensureLanguages } from '../src/modules/settings/languages.js';

const PASSWORD = 'qisso12345';
/* The paywall only bites after chapter ten, so the first demo story is long
   enough to reach it — otherwise every seeded chapter is free. */
const DEMO_STORY_CHAPTERS = CHAPTER_ACCESS.freeChapters + 2;

const STORIES = [
  {
    title: 'चाँद की गली',
    padTo: DEMO_STORY_CHAPTERS,
    description:
      'पुरानी दिल्ली की एक गली में रहने वाली मीरा की कहानी, जो हर रात छत पर चाँद से बातें करती है और एक दिन उसी छत पर किसी और को खड़ा पाती है।',
    language: 'hi',
    categories: ['romance', 'family-drama', 'social'],
    chapters: [
      {
        title: 'पहली रात',
        price: 0,
        body: 'मीरा हर रात छत पर आती थी। ऊपर चाँद, नीचे गली, और बीच में उसकी आधी अधूरी बातें। उस रात छत का दरवाज़ा खुला था और हवा में किसी की साँस थी।\n\nउसने पीछे मुड़कर देखा। एक लड़का खड़ा था, हाथ में चाय का गिलास, और चेहरे पर वैसी ही बेचैनी जैसी उसके अपने चेहरे पर थी।\n\n"तुम यहाँ क्यों हो?" मीरा ने पूछा।\n\n"मैं हर रात यहीं होता हूँ," उसने कहा, "तुम आज पहली बार दिखी हो।"',
      },
      {
        title: 'चाय और चाँद',
        price: 0,
        body: 'अगली रात मीरा दो गिलास चाय लेकर छत पर आई। उसने सोचा था कि वह नहीं आएगा। पर वह आया, और पहले से ज़्यादा चुप था।\n\n"नाम क्या है?" मीरा ने पूछा।\n\n"कबीर।"\n\n"कबीर, तुम चाँद देखते हो या गली?"\n\n"मैं तुम्हें देखता हूँ," उसने कहा, और फिर झेंपकर चाय में मुँह डाल लिया।',
      },
      {
        title: 'गली की दीवार',
        price: 25,
        body: 'गली की दीवार पर किसी ने चाक से लिख दिया था — "मीरा, छत पर आना।" मीरा ने उसे पढ़ा और मुस्कुराई। पर उसी दिन अम्मा ने कहा कि अब छत पर जाना बंद कर दो, बड़ी हो गई हो।\n\nरात भर मीरा खिड़की से चाँद को देखती रही। चाँद भी उस दिन थोड़ा उदास लग रहा था।',
      },
      {
        title: 'आख़िरी चाय',
        price: 40,
        body: 'कबीर गली छोड़कर जा रहा था। उसने मीरा के दरवाज़े पर एक लिफ़ाफ़ा छोड़ा, और उस पर लिखा — "छत पर आख़िरी चाय बाक़ी है।"\n\nमीरा सीढ़ियाँ चढ़ी। छत खाली थी, पर चाय के दो गिलास रखे थे, दोनों भाप छोड़ रहे थे। चाँद पहले से ज़्यादा चमक रहा था।\n\nउसने एक गिलास उठाया और कहा, "ठीक है कबीर, अब मैं हर रात आऊँगी।"',
      },
    ],
  },
  {
    title: 'आधी रात की आवाज़',
    description:
      'एक पुराने हवेली में तबादला हुआ परिवार हर रात तीन बजे एक आवाज़ सुनता है। आवाज़ किसी की नहीं, खुद हवेली की है।',
    language: 'hi',
    categories: ['horror', 'female-horror', 'murder-mystery'],
    chapters: [
      {
        title: 'तीन बजे',
        price: 0,
        body: 'हवेली में पहली रात कोई नहीं सोया। तीन बजे जो आवाज़ आई, वह पैरों के निशान की थी — जैसे कोई ऊपर की मंज़िल पर नंगे पैर चल रहा हो।\n\nसुबह उन्होंने देखा कि ऊपर की मंज़िल पर धूल भरी सीढ़ियों पर सचमुच पैरों के निशान थे। और वे उनके नहीं थे।',
      },
      {
        title: 'दरवाज़ा नंबर सात',
        price: 0,
        body: 'हवेली में सात दरवाज़े थे। छह खुलते थे। सातवें पर ताला था, और ताले में चाबी नहीं थी।\n\nछोटी बच्ची ने कहा, "इसके पीछे कोई रो रहा है।"\n\nबड़ों ने उसे डाँटा। पर रात को सबने सुना — सातवें दरवाज़े के पीछे से, हल्का-हल्का, किसी के रोने की आवाज़।',
      },
      {
        title: 'किसने खोला',
        price: 30,
        body: 'सुबह सातवाँ दरवाज़ा खुला था। अंदर कोई नहीं था — सिर्फ़ एक पुरानी तस्वीर, जिसमें इसी हवेली के सामने खड़ा एक परिवार मुस्कुरा रहा था।\n\nतस्वीर के नीचे लिखा था: "1947। जो यहाँ रहते हैं, वे यहाँ से नहीं जाते।"',
      },
    ],
  },
  {
    title: 'Nilavu Veedu',
    completed: true,
    description:
      'A retired teacher returns to her ancestral house in Thanjavur and finds that the garden her father planted still blooms on the same day every year — the day he died.',
    language: 'ta',
    categories: ['drama', 'family-drama', 'memoir'],
    chapters: [
      {
        title: 'The house remembers',
        price: 0,
        body: 'The gate still creaked in the same key. Lakshmi stood in the courtyard and let the sound finish before she stepped in.\n\nForty years away, and the house had kept her father\'s habit of leaving the veranda lamp lit.',
      },
      {
        title: 'The jasmine',
        price: 20,
        body: 'Every year, on the ninth of Aadi, the jasmine in the east corner bloomed in a single night. Her father had planted it the year she was born.\n\nHe had died on the ninth of Aadi too. Lakshmi had always thought it was the garden saying goodbye.',
      },
    ],
  },
  {
    title: 'The Last Local',
    completed: true,
    description:
      'A Mumbai local train driver has one rule: never look at the platform clock after midnight. One night, the clock looks back.',
    language: 'en',
    categories: ['thriller', 'murder-mystery', 'crime'],
    chapters: [
      {
        title: 'Platform 3',
        price: 0,
        body: 'The 12:40 local from Churchgate carries seven passengers and one driver. Ramesh had driven it for eleven years and never once looked at the platform clock.\n\nTonight the clock was wrong. It said 12:40, and it had said 12:40 an hour ago.',
      },
      {
        title: 'Seven passengers',
        price: 35,
        body: 'He counted them at each station. Seven. Always seven. No one got off, and no one got on, and yet the coach felt more crowded after every stop.\n\nAt Bandra, a woman in a white saree sat down beside him and asked, "Driver sahab, is this the train to 1998?"',
      },
    ],
  },
  {
    title: 'बच्चों की रेलगाड़ी',
    description:
      'गाँव के स्टेशन पर एक छोटी रेलगाड़ी रुकती है जो कहीं नहीं जाती — सिर्फ़ बच्चों को घुमाकर वापस ले आती है। आज उसमें बड़े भी चढ़ गए।',
    language: 'hi',
    categories: ['children', 'qisso-kids', 'fantasy'],
    chapters: [
      {
        title: 'छोटी रेलगाड़ी',
        price: 0,
        body: 'गाँव के स्टेशन पर रोज़ शाम चार बजे एक छोटी रेलगाड़ी आती थी। उसमें कोई डिब्बा नहीं था, बस तीन बेंच और एक सीटी।\n\nबच्चे चढ़ते, गाड़ी चलती, और आधे घंटे में सब वापस। किसी को नहीं पता था कि वह जाती कहाँ है।',
      },
      {
        title: 'एक बड़ा आदमी',
        price: 15,
        body: 'उस दिन गाड़ी में एक बड़ा आदमी चढ़ गया। बच्चों ने कहा, "अंकल, यह गाड़ी बड़ों को नहीं ले जाती।"\n\nवह हँसा और बोला, "आज ले जाएगी। मुझे भी बच्चा बनना है।"\n\nगाड़ी चली, और उस शाम सबने देखा कि अंकल वापस आते हुए गुनगुना रहे थे।',
      },
    ],
  },
  {
    title: 'एक औरत, एक कमरा, एक शहर',
    description:
      'नौकरी के लिए शहर आई एक युवा औरत के 30 दिन — किराए का कमरा, मेट्रो की भीड़, और रोज़ बढ़ती हुई अकेलेपन की आवाज़।',
    language: 'hi',
    categories: ['drama', 'feminist', 'life'],
    chapters: [
      {
        title: 'पहला दिन',
        price: 0,
        body: 'कमरा छोटा था — एक खिड़की, एक चारपाई, और बाथरूम में बाल्टी भरने की जगह। मकान मालकिन ने कहा, "लड़कियाँ रहती हैं यहाँ, कोई दिक्कत नहीं।"\n\nरात को शहर की आवाज़ें आईं — कुत्ते, गाड़ियाँ, और कहीं दूर किसी का हँसना।',
      },
      {
        title: 'तीसरा हफ़्ता',
        price: 20,
        body: 'मेट्रो में उसे रोज़ वही चेहरे दिखते। वह सोचती — इनमें से कोई भी मेरा नाम नहीं जानता, और मैं इनमें से किसी का नाम नहीं जानती।\n\nफिर एक दिन एक औरत उसके पास बैठी और बोली, "तुम नई हो ना? मैं भी पहले ऐसे ही बैठती थी।"',
      },
    ],
  },
];

/* Stories seeded before the three-shelf model carry a single category, so a
   re-run tops them up from the same STORIES list instead of skipping them. */
async function topUpCategories(storyId: string, slugs: string[]): Promise<void> {
  const have = await prisma.storyCategory.count({ where: { storyId } });
  if (have >= slugs.length) return;
  await prisma.storyCategory.deleteMany({ where: { storyId } });
  await prisma.storyCategory.createMany({
    data: slugs.map((slug, rank) => ({ storyId, slug, rank })),
  });
  await prisma.story.update({ where: { id: storyId }, data: { category: slugs[0]! } });
}

async function main(): Promise<void> {
  console.log('Seeding Qisso…');

  // The catalogue every picker and filter reads; admins extend it later.
  await ensureLanguages();

  for (const pack of COIN_PACKS) {
    await prisma.coinPack.upsert({
      where: { id: pack.id },
      create: { id: pack.id, coins: pack.coins, priceInPaise: pack.priceInPaise, label: pack.label },
      update: { coins: pack.coins, priceInPaise: pack.priceInPaise, label: pack.label },
    });
  }

  const passwordHash = hashPassword(PASSWORD);

  const writer = await prisma.user.upsert({
    where: { email: 'lekhak@qisso.app' },
    create: {
      email: 'lekhak@qisso.app',
      passwordHash,
      displayName: 'Qisso लेखक',
      role: 'WRITER',
      locale: 'hi',
      wallet: { create: {} },
    },
    update: {},
  });

  await prisma.user.update({
    where: { email: 'lekhak@qisso.app' },
    data: { verified: true, verifiedTier: 'GOLD', verifiedAt: new Date() },
  });

  const reader = await prisma.user.upsert({
    where: { email: 'pathak@qisso.app' },
    create: {
      email: 'pathak@qisso.app',
      passwordHash,
      displayName: 'Qisso पाठक',
      role: 'READER',
      locale: 'hi',
      wallet: { create: { coinBalance: 120, lifetimePurchased: 120 } },
    },
    update: {},
  });

  const admin = await prisma.user.upsert({
    where: { email: 'admin@qisso.app' },
    create: {
      email: 'admin@qisso.app',
      passwordHash,
      displayName: 'Qisso एडमिन',
      role: 'ADMIN',
      locale: 'hi',
      wallet: { create: {} },
    },
    update: { role: 'ADMIN' },
  });

  await prisma.kyc.upsert({
    where: { userId: writer.id },
    create: {
      userId: writer.id,
      panHash: 'seed-pan-hash',
      panCiphertext: 'seed',
      panIv: 'seed',
      panAuthTag: 'seed',
      panLast4: '2345',
      status: 'VERIFIED',
      verifiedAt: new Date(),
    },
    update: {},
  });

  for (const story of STORIES) {
    const slug = `${story.title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40)}-demo`;
    const existing = await prisma.story.findUnique({ where: { slug } });
    if (existing) {
      await topUpCategories(existing.id, story.categories);
      continue;
    }

    const created = await prisma.story.create({
      data: {
        authorId: writer.id,
        slug,
        title: story.title,
        description: story.description,
        language: story.language,
        category: story.categories[0]!,
        categories: {
          create: story.categories.map((slug, rank) => ({ slug, rank })),
        },
        // Every seeded story is live; a couple finish so both readable states appear.
        status: story.completed ? 'COMPLETED' : 'ONGOING',
        publishedAt: new Date(Date.now() - Math.random() * 7 * 24 * 60 * 60 * 1000),
        readCount: Math.floor(Math.random() * 400) + 40,
        likeCount: Math.floor(Math.random() * 40) + 4,
        shareCount: Math.floor(Math.random() * 60) + 6,
        commentCount: 1,
      },
    });

    const planned: Array<{ title: string; price: number; body: string }> = [...story.chapters];
    const padTo = 'padTo' in story ? Number(story.padTo) : 0;
    while (planned.length < padTo) {
      const next = planned.length + 1;
      planned.push({
        title: `छत पर एक और रात ${next}`,
        price: next > CHAPTER_ACCESS.freeChapters ? 20 : 0,
        body: `मीरा ने छत का दरवाज़ा खोला। ${next}वीं रात भी चाँद वहीं था, और कबीर की चाय की भाप हवा में।\n\n"आज क्या सुनाओगे?" उसने पूछा।\n\n"आज तुम सुनाओ," कबीर ने कहा। मीरा हँसी, और गली की सारी रोशनी उसकी आवाज़ में उतर आई।`,
      });
    }

    let index = 0;
    for (const chapter of planned) {
      index += 1;
      const premium = chapter.price > 0 && index > CHAPTER_ACCESS.freeChapters;
      await prisma.chapter.create({
        data: {
          storyId: created.id,
          index,
          title: chapter.title,
          body: premium ? null : chapter.body,
          isPremium: premium,
          coinPrice: chapter.price,
          wordCount: chapter.body.split(/\s+/).filter(Boolean).length,
          status: 'PUBLISHED',
          publishedAt: created.publishedAt,
          ...(premium ? { premiumBody: { create: encrypt(chapter.body) } } : {}),
        },
      });
    }

    const chapters = await prisma.chapter.findMany({ where: { storyId: created.id } });
    await prisma.story.update({
      where: { id: created.id },
      data: {
        chapterCount: chapters.length,
        freeChapterCount: chapters.filter((c) => !c.isPremium).length,
        ratingSum: 4 + (index % 2),
        ratingCount: 1,
      },
    });

    await prisma.rating.create({
      data: { userId: reader.id, storyId: created.id, stars: 4 + (index % 2) },
    });
    await prisma.comment.create({
      data: { userId: reader.id, storyId: created.id, body: 'बहुत सुंदर लिखा है। अगले अध्याय का इंतज़ार रहेगा।' },
    });
    await prisma.like.create({ data: { userId: reader.id, storyId: created.id } });
  }

  const pendingPayout = await prisma.payoutRequest.findFirst({
    where: { authorId: writer.id, status: 'REQUESTED' },
  });
  if (!pendingPayout) {
    await prisma.payoutRequest.create({
      data: {
        authorId: writer.id,
        coins: 350,
        status: 'REQUESTED',
        bankAccountMasked: '****4321',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Qisso लेखक',
      },
    });
  }

  const firstStory = await prisma.story.findFirst({ where: { authorId: writer.id } });
  if (firstStory) {
    const openReport = await prisma.report.findFirst({ where: { status: 'OPEN' } });
    if (!openReport) {
      await prisma.report.create({
        data: {
          reporterId: reader.id,
          targetType: 'STORY',
          targetId: firstStory.id,
          reason: 'COPYRIGHT',
          details: 'इस कहानी का कुछ हिस्सा कहीं और प्रकाशित सामग्री से मिलता है।',
        },
      });
    }
  }

  await prisma.follow.upsert({
    where: { followerId_followingId: { followerId: reader.id, followingId: writer.id } },
    create: { followerId: reader.id, followingId: writer.id },
    update: {},
  });

  // Backfill counters for rows seeded before the share/comment counters existed.
  const uncounted = await prisma.story.findMany({ where: { shareCount: 0 } });
  for (const story of uncounted) {
    const comments = await prisma.comment.count({ where: { storyId: story.id, deletedAt: null } });
    await prisma.story.update({
      where: { id: story.id },
      data: {
        shareCount: 6 + Math.floor(Math.random() * 60),
        commentCount: comments,
      },
    });
  }

  // Spread seeded shares and comments over the past two weeks so the author
  // dashboard's daily chart shows a real trend instead of one tall bar.
  const DAY_MS = 24 * 60 * 60 * 1000;
  if ((await prisma.auditLog.count({ where: { action: 'STORY_SHARED' } })) === 0) {
    const shared = await prisma.story.findMany({
      select: { id: true, shareCount: true, authorId: true },
    });
    const rows = shared.flatMap((story) =>
      Array.from({ length: story.shareCount }, (_, index) => ({
        actorId: story.authorId,
        action: 'STORY_SHARED',
        targetType: 'STORY',
        targetId: story.id,
        createdAt: new Date(Date.now() - (index % 14) * DAY_MS - (index % 9) * 60 * 60 * 1000),
      })),
    );
    if (rows.length > 0) await prisma.auditLog.createMany({ data: rows });
  }

  const seededComments = await prisma.comment.findMany({ select: { id: true } });
  for (const [index, comment] of seededComments.entries()) {
    await prisma.comment.update({
      where: { id: comment.id },
      data: { createdAt: new Date(Date.now() - (index % 14) * DAY_MS - (index % 5) * 3600 * 1000) },
    });
  }

  const existingAds = await prisma.adImpression.count();
  if (existingAds === 0) {
    const placements = ['list-banner', 'story-sidebar', 'chapter-end', 'interstitial'];
    const seedStories = await prisma.story.findMany({ select: { id: true }, take: 5 });
    const rows = [] as Array<{ placement: string; storyId: string | null; createdAt: Date }>;
    for (let day = 0; day < 14; day += 1) {
      for (const placement of placements) {
        const hits = 3 + ((day * 7 + placement.length) % 9);
        for (let hit = 0; hit < hits; hit += 1) {
          rows.push({
            placement,
            storyId: seedStories[(day + hit) % Math.max(seedStories.length, 1)]?.id ?? null,
            createdAt: new Date(Date.now() - day * 24 * 60 * 60 * 1000),
          });
        }
      }
    }
    await prisma.adImpression.createMany({ data: rows });
  }

  // Social demo data: a few neighbours in the feed, chat rooms and an inbox.
  const community = [
    { email: 'priya@qisso.app', displayName: 'प्रिया', tier: 'SILVER' as const },
    { email: 'suraj@qisso.app', displayName: 'सूरज सिंह', tier: null },
    { email: 'anubhav@qisso.app', displayName: 'अनुभव', tier: 'DIAMOND' as const },
    { email: 'indukala@qisso.app', displayName: 'इंदुकला', tier: null },
  ];

  const neighbours = [] as Array<{ id: string; displayName: string }>;
  for (const person of community) {
    const row = await prisma.user.upsert({
      where: { email: person.email },
      create: {
        email: person.email,
        passwordHash,
        displayName: person.displayName,
        role: 'READER',
        locale: 'hi',
        verified: Boolean(person.tier),
        verifiedTier: person.tier,
        verifiedAt: person.tier ? new Date() : null,
        wallet: { create: { coinBalance: 40 } },
      },
      update: { verified: Boolean(person.tier), verifiedTier: person.tier },
    });
    neighbours.push({ id: row.id, displayName: row.displayName });
  }

  if ((await prisma.post.count()) === 0) {
    const seededPosts = [
      { author: writer.id, body: 'आज “The Last Local” का नया भाग लिखा। मुंबई की लोकल में बैठकर कहानी और भी ज़िंदा लगने लगी।', likes: 24 },
      { author: neighbours[0]!.id, body: 'Qisso पर पहली बार पढ़ा और रात 2 बज गए। इतनी अच्छी हिंदी कहानियाँ कहीं नहीं मिलीं।', likes: 12 },
      { author: neighbours[1]!.id, body: 'सवाल: प्रीमियम अध्याय अनलॉक करने के बाद दोबारा कॉइन कटते हैं?', likes: 5 },
      { author: neighbours[2]!.id, body: 'डायमंड मेंबरशिप ले ली — सुपरफैन चैटरूम में मज़ा आ रहा है। सब आ जाओ!', likes: 31 },
      { author: neighbours[3]!.id, body: 'तमिल कहानी “Nilavu Veedu” का अनुवाद किसी ने पढ़ा? भाषा बदलकर ज़रूर देखें।', likes: 9 },
    ];
    for (const [index, item] of seededPosts.entries()) {
      const post = await prisma.post.create({
        data: {
          authorId: item.author,
          body: item.body,
          likeCount: item.likes,
          commentCount: index === 2 ? 1 : 0,
          createdAt: new Date(Date.now() - index * 5 * 60 * 60 * 1000),
        },
      });
      if (index === 2) {
        await prisma.postComment.create({
          data: {
            postId: post.id,
            userId: writer.id,
            body: 'नहीं, एक बार अनलॉक हुआ अध्याय हमेशा खुला रहता है।',
          },
        });
      }
      await prisma.postLike.create({ data: { postId: post.id, userId: reader.id } }).catch(() => undefined);
    }
  }

  if ((await prisma.chatRoom.count()) === 0) {
    const superfan = await prisma.chatRoom.create({
      data: {
        name: 'सुपरफैन चैटरूम',
        kind: 'SUPERFAN',
        description: 'सब्सक्राइब्ड पाठकों के लिए — लेखक सीधे जवाब देते हैं',
        memberCount: 2,
        members: { create: [{ userId: writer.id, role: 'OWNER' }, { userId: neighbours[2]!.id }] },
      },
    });
    const club = await prisma.chatRoom.create({
      data: {
        name: 'Qisso कहानी क्लब',
        kind: 'PUBLIC',
        description: 'हर भाषा के पाठक और लेखक एक जगह',
        memberCount: 3,
        members: {
          create: [
            { userId: writer.id, role: 'OWNER' },
            { userId: reader.id },
            { userId: neighbours[0]!.id },
          ],
        },
      },
    });
    const direct = await prisma.chatRoom.create({
      data: {
        name: 'Qisso लेखक · Qisso पाठक',
        kind: 'DIRECT',
        memberCount: 2,
        members: { create: [{ userId: writer.id }, { userId: reader.id }] },
      },
    });

    const messages: Array<[string, string, string, number]> = [
      [superfan.id, writer.id, 'स्वागत है! इस हफ़्ते “The Last Local” का नया भाग आ रहा है।', 26],
      [superfan.id, neighbours[2]!.id, 'बहुत बढ़िया! डायमंड मेंबरशिप से सबसे पहले पढ़ने को मिलेगा?', 25],
      [club.id, neighbours[0]!.id, 'किसी ने तमिल कहानी Nilavu Veedu पढ़ी? अनुवाद बहुत सुंदर है।', 20],
      [club.id, reader.id, 'हाँ! भाषा बदलकर पढ़ा, मज़ा आ गया।', 19],
      [direct.id, writer.id, 'आपकी टिप्पणी पढ़ी — धन्यवाद! अगला भाग रविवार को।', 2],
    ];
    for (const [roomId, userId, body, hoursAgo] of messages) {
      await prisma.chatMessage.create({
        data: {
          roomId,
          userId,
          body,
          createdAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000),
        },
      });
    }
    await prisma.chatMember.updateMany({
      where: { roomId: direct.id, userId: reader.id },
      data: { lastReadAt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    });
  }

  if ((await prisma.notification.count()) === 0) {
    const inbox: Array<{ userId: string; type: string; title: string; body: string; href: string; hoursAgo: number }> = [
      { userId: reader.id, type: 'POST_LIKE', title: 'Qisso लेखक ने आपकी पोस्ट पसंद की', body: 'आज “The Last Local” का नया भाग लिखा…', href: '/feed', hoursAgo: 3 },
      { userId: reader.id, type: 'MESSAGE', title: 'Qisso लेखक का नया संदेश', body: 'आपकी टिप्पणी पढ़ी — धन्यवाद!', href: '/feed', hoursAgo: 2 },
      { userId: reader.id, type: 'MEMBERSHIP', title: 'सिल्वर मेंबरशिप के लिए 30% छूट', body: 'इस हफ़्ते खत्म हो रही है।', href: '/membership', hoursAgo: 20 },
      { userId: writer.id, type: 'POST_COMMENT', title: 'Qisso पाठक ने आपकी पोस्ट पर टिप्पणी की', body: 'नहीं, एक बार अनलॉक हुआ अध्याय…', href: '/feed', hoursAgo: 5 },
    ];
    for (const item of inbox) {
      await prisma.notification.create({
        data: {
          userId: item.userId,
          type: item.type,
          title: item.title,
          body: item.body,
          href: item.href,
          createdAt: new Date(Date.now() - item.hoursAgo * 60 * 60 * 1000),
        },
      });
    }
  }

  if ((await prisma.membership.count()) === 0) {
    await prisma.membership.create({
      data: {
        userId: neighbours[2]!.id,
        tier: 'DIAMOND',
        priceInPaise: 49900,
        expiresAt: new Date(Date.now() + 26 * 24 * 60 * 60 * 1000),
      },
    });
  }

  console.log('Seed complete.');
  console.log(`  writer: lekhak@qisso.app / ${PASSWORD}`);
  console.log(`  reader: pathak@qisso.app / ${PASSWORD} (120 coins)`);
  console.log(`  admin:  ${admin.email} / ${PASSWORD}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
