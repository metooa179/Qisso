import { COIN_PACKS } from '@katha/shared';
import { prisma } from '../src/lib/db.js';
import { encrypt, hashPassword } from '../src/lib/crypto.js';

const PASSWORD = 'katha12345';

const STORIES = [
  {
    title: 'चाँद की गली',
    description:
      'पुरानी दिल्ली की एक गली में रहने वाली मीरा की कहानी, जो हर रात छत पर चाँद से बातें करती है और एक दिन उसी छत पर किसी और को खड़ा पाती है।',
    language: 'hi',
    category: 'romance',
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
    category: 'horror',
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
    description:
      'A retired teacher returns to her ancestral house in Thanjavur and finds that the garden her father planted still blooms on the same day every year — the day he died.',
    language: 'ta',
    category: 'drama',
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
    description:
      'A Mumbai local train driver has one rule: never look at the platform clock after midnight. One night, the clock looks back.',
    language: 'en',
    category: 'thriller',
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
    category: 'children',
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
    category: 'drama',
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

async function main(): Promise<void> {
  console.log('Seeding Katha…');

  for (const pack of COIN_PACKS) {
    await prisma.coinPack.upsert({
      where: { id: pack.id },
      create: { id: pack.id, coins: pack.coins, priceInPaise: pack.priceInPaise, label: pack.label },
      update: { coins: pack.coins, priceInPaise: pack.priceInPaise, label: pack.label },
    });
  }

  const passwordHash = hashPassword(PASSWORD);

  const writer = await prisma.user.upsert({
    where: { email: 'lekhak@katha.app' },
    create: {
      email: 'lekhak@katha.app',
      passwordHash,
      displayName: 'कथा लेखक',
      role: 'WRITER',
      locale: 'hi',
      wallet: { create: {} },
    },
    update: {},
  });

  const reader = await prisma.user.upsert({
    where: { email: 'pathak@katha.app' },
    create: {
      email: 'pathak@katha.app',
      passwordHash,
      displayName: 'कथा पाठक',
      role: 'READER',
      locale: 'hi',
      wallet: { create: { coinBalance: 120, lifetimePurchased: 120 } },
    },
    update: {},
  });

  const admin = await prisma.user.upsert({
    where: { email: 'admin@katha.app' },
    create: {
      email: 'admin@katha.app',
      passwordHash,
      displayName: 'कथा एडमिन',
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
    if (existing) continue;

    const created = await prisma.story.create({
      data: {
        authorId: writer.id,
        slug,
        title: story.title,
        description: story.description,
        language: story.language,
        category: story.category,
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - Math.random() * 7 * 24 * 60 * 60 * 1000),
        readCount: Math.floor(Math.random() * 400),
        likeCount: Math.floor(Math.random() * 40),
      },
    });

    let index = 0;
    for (const chapter of story.chapters) {
      index += 1;
      const premium = chapter.price > 0;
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
        accountHolderName: 'कथा लेखक',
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

  console.log('Seed complete.');
  console.log(`  writer: lekhak@katha.app / ${PASSWORD}`);
  console.log(`  reader: pathak@katha.app / ${PASSWORD} (120 coins)`);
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
