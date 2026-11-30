import { Link } from 'react-router-dom';
import { usePrefs } from '../lib/prefs';

type Doc = 'terms' | 'privacy' | 'policy';

interface Section {
  heading: string;
  body: string[];
}

const COPY: Record<'hi' | 'en', Record<Doc, { title: string; updated: string; sections: Section[] }>> =
  {
    hi: {
      terms: {
        title: 'सेवा की शर्तें',
        updated: 'अंतिम अद्यतन: 24 नवंबर 2026',
        sections: [
          {
            heading: '1. खाता',
            body: [
              'Qisso पर पढ़ने, लिखने और कमाने के लिए एक खाता चाहिए। आपकी जानकारी सही होनी चाहिए और पासवर्ड की सुरक्षा आपकी ज़िम्मेदारी है।',
              '13 साल से कम उम्र के बच्चे अपना खाता नहीं बना सकते। कॉइन खरीदने और कमाई निकालने के लिए 18 साल पूरे होने चाहिए।',
            ],
          },
          {
            heading: '2. आपकी कहानियाँ आपकी रहती हैं',
            body: [
              'आप जो लिखते हैं, उसका मालिकाना आपके पास रहता है। Qisso को आपकी कहानी दिखाने, बाँटने और बेचने का सिर्फ़ गैर-विशिष्ट अधिकार मिलता है — वह भी तब तक, जब तक कहानी मंच पर है।',
              'कहानी हटाने पर नई बिक्री बंद हो जाती है; पहले से खरीदे गए पाठकों की पहुँच बनी रहती है।',
            ],
          },
          {
            heading: '3. कॉइन और सदस्यता',
            body: [
              'कॉइन पहले से भुगतान किया हुआ क्रेडिट हैं। इन्हें रुपये में वापस नहीं बदला जा सकता और ये दूसरे खाते में नहीं भेजे जा सकते।',
              'सदस्यता अवधि खत्म होने पर ऐड-फ्री पढ़ना और सदस्य लाभ बंद हो जाते हैं। लेकिन जो अध्याय पहले ही अनलॉक हैं, वे अनलॉक रहते हैं।',
            ],
          },
          {
            heading: '4. लेखक की कमाई',
            body: [
              'हर बिक्री का 70% लेखक के खाते में जाता है। निकासी के लिए पैन सत्यापन (KYC) ज़रूरी है और न्यूनतम 100 कॉइन होने चाहिए।',
              'कॉपीराइट का उल्लंघन, दूसरों की कहानी की नकल या भ्रामक सामग्री पर कमाई रोकी जा सकती है।',
            ],
          },
          {
            heading: '5. क्या नहीं लिखें',
            body: [
              'बच्चों का यौन शोषण, धमकी, नफ़रत फैलाने वाली सामग्री, गैर-सहमति वाली निजी जानकारी और अवैध काम की सामग्री मंच पर नहीं चलेगी।',
              'रिपोर्ट मिलने पर समीक्षा होती है; दोहराए जाने पर खाता बंद किया जा सकता है।',
            ],
          },
          {
            heading: '6. बदलाव',
            body: [
              'शर्तें बदलने पर इस पन्ने पर नई तारीख के साथ बदलाव दिखेगा। बड़ा बदलाव होने पर ऐप में सूचना भी मिलेगी।',
            ],
          },
        ],
      },
      policy: {
        title: 'सामग्री नीति',
        updated: 'अंतिम अद्यतन: 24 नवंबर 2026',
        sections: [
          {
            heading: '1. यहाँ क्या नहीं चलेगा',
            body: [
              'धमकी, डराना या किसी को नुकसान पहुँचाने की धमकी।',
              'नफ़रत फैलाने वाली बात, किसी समुदाय को नीचा दिखाना।',
              'अवैध काम, जैसे बच्चों का यौन शोषण, मादक पदार्थ की खरीद-बिक्री या हथियार।',
              'किसी और की कहानी या लेख चुराकर छापना (कॉपीराइट उल्लंघन)।',
              'स्पैम, बार-बार भेजा गया विज्ञापन, या फ़र्ज़ी लिंक।',
              'किसी और का नाम या पहचान इस्तेमाल करना।',
              'ठगी — पैसे माँगना, निवेश का झाँसा, या नकली इनाम।',
            ],
          },
          {
            heading: '2. रिपोर्ट कैसे करें',
            body: [
              'हर कहानी, अध्याय, टिप्पणी, पोस्ट, प्रोफ़ाइल और संदेश पर रिपोर्ट का बटन है। कारण चुनें और ज़रूरत हो तो थोड़ा विवरण लिखें।',
              'रिपोर्ट करने वाले का नाम दूसरों को नहीं दिखता। जिसे रिपोर्ट किया गया, उसे भी रिपोर्टर का नाम नहीं बताया जाता।',
            ],
          },
          {
            heading: '3. समीक्षा',
            body: [
              'धमकी, अवैध सामग्री और खुद को नुकसान पहुँचाने की रिपोर्ट सबसे पहले देखी जाती हैं।',
              'हर रिपोर्ट का नतीजा रिपोर्ट करने वाले को सूचना में बताया जाता है — स्वीकार हुई या खारिज।',
              'जिस सामग्री पर रोक लगती है, उसके लेखक को भी सूचना जाती है ताकि वह अपनी बात रख सके।',
            ],
          },
          {
            heading: '4. कॉपीराइट शिकायत',
            body: [
              'अगर आपकी रचना बिना अनुमति छपी है, तो खाता बनाए बिना भी शिकायत भेजी जा सकती है: कहानी या अध्याय का लिंक, आपका नाम, ईमेल और यह बताएँ कि मूल रचना कहाँ छपी है।',
              'शिकायत के साथ यह कहना ज़रूरी है कि आप सच बोल रहे हैं और आपके पास इस रचना का अधिकार है। झूठी शिकायत पर कार्रवाई हो सकती है।',
              'सामग्री तुरंत नहीं हटाई जाती। समीक्षा के बाद हटाई जाती है, और लेखक को जवाब देने का मौका मिलता है।',
              'अगर शिकायत गलत निकली, तो रचना उसी स्थिति में बहाल कर दी जाती है जिसमें वह पहले थी।',
            ],
          },
          {
            heading: '5. कार्रवाई',
            body: [
              'पहली बार: सामग्री हटाना और चेतावनी।',
              'दोहराने पर: कुछ दिन का निलंबन।',
              'गंभीर या बार-बार के मामले में: खाता स्थायी रूप से बंद, और कमाई रोकी जा सकती है।',
            ],
          },
          {
            heading: '6. अपील',
            body: [
              'अगर आपको लगता है कि फ़ैसला गलत था, तो ऐप में मीरा से अपील दर्ज कराएँ या support@qisso.app पर लिखें। अपील दूसरे समीक्षक के पास जाती है।',
            ],
          },
        ],
      },
      privacy: {
        title: 'गोपनीयता नीति',
        updated: 'अंतिम अद्यतन: 24 नवंबर 2026',
        sections: [
          {
            heading: '1. हम क्या इकट्ठा करते हैं',
            body: [
              'खाता बनाने के लिए ईमेल या मोबाइल नंबर, नाम, भाषा और — अगर आप दें — जन्मतिथि और लिंग।',
              'पढ़ने और लिखने की गतिविधि: कौन से अध्याय खुले, कॉइन का हिसाब, टिप्पणियाँ, लाइक और शेयर। ये आपकी लाइब्रेरी और लेखक के आँकड़े दिखाने के लिए ज़रूरी हैं।',
            ],
          },
          {
            heading: '2. पैन और KYC',
            body: [
              'लेखक का पैन कभी सीधे सेव नहीं होता। हम उसका एन्क्रिप्टेड रूप और एक गुप्त हैश रखते हैं, ताकि एक ही पैन दो खातों में न जुड़े। स्क्रीन पर सिर्फ़ आखिरी 4 अंक दिखते हैं।',
            ],
          },
          {
            heading: '3. भुगतान',
            body: [
              'भुगतान Razorpay से होता है। कार्ड या UPI की पूरी जानकारी Qisso के सर्वर पर नहीं आती — सिर्फ़ ऑर्डर आईडी और भुगतान की स्थिति।',
            ],
          },
          {
            heading: '4. विज्ञापन',
            body: [
              'मुफ़्त पाठकों को विज्ञापन दिखते हैं। विज्ञापन प्लेसमेंट के बारे में सिर्फ़ यह गिनती दर्ज होती है कि कहाँ विज्ञापन दिखा — आपकी पहचान नहीं बेची जाती।',
              'ऐड-फ्री सदस्यता लेने पर विज्ञापन और उनकी गिनती दोनों बंद हो जाती हैं।',
            ],
          },
          {
            heading: '5. आपके अधिकार',
            body: [
              'आप अपनी जानकारी देख, सुधार या मिटा सकते हैं। खाता मिटाने पर कहानियाँ, टिप्पणियाँ और संदेश भी हट जाते हैं; बही-खाते की प्रविष्टियाँ कानूनी कारणों से सुरक्षित रहती हैं।',
              'सवालों के लिए ऐप में मीरा से पूछें या privacy@qisso.app पर लिखें।',
            ],
          },
        ],
      },
    },
    en: {
      terms: {
        title: 'Terms of service',
        updated: 'Last updated 24 November 2026',
        sections: [
          {
            heading: '1. Your account',
            body: [
              'Reading, writing and earning on Qisso needs an account. Keep your details accurate and your password safe.',
              'You must be at least 13 to hold an account, and 18 to buy coins or withdraw earnings.',
            ],
          },
          {
            heading: '2. Your stories stay yours',
            body: [
              'You own what you write. Qisso gets a non-exclusive licence to show, share and sell your story while it is on the platform.',
              'Taking a story down stops new sales; readers who already paid keep their access.',
            ],
          },
          {
            heading: '3. Coins and membership',
            body: [
              'Coins are prepaid credit. They cannot be exchanged back into money or moved to another account.',
              'When a membership lapses, ad-free reading and member perks stop — chapters you already unlocked stay unlocked.',
            ],
          },
          {
            heading: '4. Writer earnings',
            body: [
              'Writers receive 70% of each sale. Withdrawals need a verified PAN (KYC) and a balance of at least 100 coins.',
              'Earnings can be withheld for plagiarism, copyright infringement or misleading content.',
            ],
          },
          {
            heading: '5. What is not allowed',
            body: [
              'Child sexual abuse material, threats, hate speech, non-consensual personal data and illegal activity are not allowed.',
              'Reports are reviewed; repeat violations can close an account.',
            ],
          },
          {
            heading: '6. Changes',
            body: ['This page shows a new date whenever the terms change. Big changes are announced in the app.'],
          },
        ],
      },
      policy: {
        title: 'Content policy',
        updated: 'Last updated 24 November 2026',
        sections: [
          {
            heading: '1. What is not allowed',
            body: [
              'Threats, intimidation, or wishing harm on a person.',
              'Hate speech, or putting a community down.',
              'Illegal activity, such as child sexual abuse material, drug sales or weapons.',
              'Publishing someone else’s story or article as your own (copyright infringement).',
              'Spam, repeated advertising, or links that go nowhere honest.',
              'Using another person’s name or identity.',
              'Fraud — asking for money, promising returns, or fake prizes.',
            ],
          },
          {
            heading: '2. How to report',
            body: [
              'Every story, chapter, comment, post, profile and message has a report button. Pick a reason and add detail if it helps.',
              'A reporter’s name is never shown to the person reported, and never to other readers.',
            ],
          },
          {
            heading: '3. Review',
            body: [
              'Threats, illegal content and self-harm reports are read first.',
              'The reporter is told the outcome of every report, whether it was accepted or declined.',
              'The author of anything taken down is also told, so they can answer.',
            ],
          },
          {
            heading: '4. Copyright complaints',
            body: [
              'If your work is published here without permission, you can complain without creating an account: send the story or chapter link, your name, your email, and where the original was published.',
              'A notice has to state that you are telling the truth and that you hold the rights. A knowingly false claim can be acted on.',
              'Nothing is removed automatically. It comes down after review, and the author gets a chance to answer.',
              'If a claim turns out to be wrong, the work is restored to exactly the state it was in before.',
            ],
          },
          {
            heading: '5. Enforcement',
            body: [
              'First time: the content comes down and a warning is issued.',
              'Repeated: suspension for a number of days.',
              'Serious or persistent: the account is closed for good, and earnings can be held.',
            ],
          },
          {
            heading: '6. Appeals',
            body: [
              'If a decision looks wrong, ask Meera in the app to file an appeal, or write to support@qisso.app. An appeal goes to a different reviewer.',
            ],
          },
        ],
      },
      privacy: {
        title: 'Privacy policy',
        updated: 'Last updated 24 November 2026',
        sections: [
          {
            heading: '1. What we collect',
            body: [
              'To create an account: email or phone number, display name and language — plus birth date and gender if you choose to share them.',
              'Reading and writing activity: chapters opened, coin history, comments, likes and shares. We need this to build your library and the writer analytics.',
            ],
          },
          {
            heading: '2. PAN and KYC',
            body: [
              'A writer PAN is never stored in the clear. We keep it encrypted and store a keyed hash so one PAN cannot join two accounts. Screens show only the last four characters.',
            ],
          },
          {
            heading: '3. Payments',
            body: [
              'Payments run through Razorpay. Card and UPI details never reach Qisso servers — only the order id and the payment status do.',
            ],
          },
          {
            heading: '4. Advertising',
            body: [
              'Free readers see ads. For each ad we record only that a placement was shown, never who saw it, and we do not sell your identity.',
              'An ad-free membership stops both the ads and that counting.',
            ],
          },
          {
            heading: '5. Your choices',
            body: [
              'You can view, correct or delete your information. Deleting an account removes stories, comments and messages; ledger entries stay for legal reasons.',
              'Ask Meera in the app or write to privacy@qisso.app.',
            ],
          },
        ],
      },
    },
  };

export function Legal({ doc }: { doc: Doc }) {
  const { locale } = usePrefs();
  const copy = COPY[locale === 'hi' ? 'hi' : 'en'][doc];

  return (
    <div className="min-h-screen bg-ink-50">
      <div className="mx-auto max-w-2xl px-4 py-10">
      <Link to="/" className="text-xs text-ink-400 hover:text-ink-700">
        ← Qisso
      </Link>
      <h1 className="mt-3 font-display text-2xl font-semibold text-ink-900">{copy.title}</h1>
      <p className="mt-1 text-xs text-ink-400">{copy.updated}</p>
      <div className="mt-6 space-y-5">
        {copy.sections.map((section) => (
          <section key={section.heading}>
            <h2 className="text-sm font-semibold text-ink-800">{section.heading}</h2>
            {section.body.map((paragraph) => (
              <p key={paragraph} className="mt-1.5 text-sm leading-relaxed text-ink-600">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
      </div>
      <div className="mt-8 flex gap-4 text-xs">
        <Link to="/terms" className="text-saffron-600 underline">
          {COPY[locale === 'hi' ? 'hi' : 'en'].terms.title}
        </Link>
        <Link to="/privacy" className="text-saffron-600 underline">
          {COPY[locale === 'hi' ? 'hi' : 'en'].privacy.title}
        </Link>
        <Link to="/policy" className="text-saffron-600 underline">
          {COPY[locale === 'hi' ? 'hi' : 'en'].policy.title}
        </Link>
      </div>
      </div>
    </div>
  );
}
