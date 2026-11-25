import { COIN_PACKS, ECONOMY } from '@qisso/shared';

export interface SupportAction {
  label: string;
  href: string;
}

export interface SupportIntent {
  id: string;
  question: string;
  keywords: string[];
  reply: string;
  actions?: SupportAction[];
}

/**
 * Rule-based knowledge base for the in-app helper. Answers stay deterministic so the bot
 * never invents coin prices, payout rules or refund promises.
 */
export const SUPPORT_INTENTS: SupportIntent[] = [
  {
    id: 'coins',
    question: 'कॉइन कैसे खरीदें?',
    keywords: ['कॉइन', 'coin', 'सिक्के', 'पैसे डाल', 'recharge', 'टॉप अप', 'topup', 'खरीद'],
    reply: `कॉइन बटुए से खरीदे जाते हैं। पैक: ${COIN_PACKS.map(
      (pack) => `${pack.coins} कॉइन ₹${pack.priceInPaise / 100}`,
    ).join(' · ')}। UPI या कार्ड से भुगतान Razorpay करता है और कॉइन तुरंत जुड़ जाते हैं।`,
    actions: [{ label: 'बटुआ खोलें', href: '/wallet' }],
  },
  {
    id: 'unlock',
    question: 'प्रीमियम अध्याय कैसे खुलेगा?',
    keywords: ['अनलॉक', 'unlock', 'प्रीमियम अध्याय', 'लॉक', 'locked', 'खोल'],
    reply:
      'प्रीमियम अध्याय पर “अनलॉक करें” दबाएँ। अध्याय की कीमत लेखक तय करता है (0 से ' +
      `${ECONOMY.maxChapterPrice} कॉइन)। कॉइन कटते ही अध्याय हमेशा के लिए आपके खाते में खुल जाता है — दोबारा भुगतान नहीं लगेगा।`,
  },
  {
    id: 'refund',
    question: 'गलत कटौती का रिफ़ंड कैसे मिलेगा?',
    keywords: ['रिफंड', 'refund', 'वापस', 'गलत कट', 'पैसे कट गए', 'double', 'दो बार'],
    reply:
      'भुगतान की जाँच हमारी टीम 48 घंटे में करती है। “अपनी भुगतान गतिविधि” में ऑर्डर आईडी देखकर सहायता टिकट भेजें — गलत कटौती पुष्ट होने पर कॉइन वापस मिलते हैं।',
    actions: [{ label: 'भुगतान गतिविधि', href: '/wallet' }],
  },
  {
    id: 'payout',
    question: 'लेखक की कमाई कब निकलेगी?',
    keywords: ['पेआउट', 'payout', 'कमाई', 'earning', 'निकासी', 'बैंक', 'withdraw'],
    reply:
      `हर कॉइन खर्च का ${ECONOMY.authorShareBps / 100}% लेखक की कमाई में जाता है। निकासी के लिए KYC (PAN) पूरा होना ज़रूरी है; रिक्वेस्ट के बाद 3–5 कार्यदिवस में बैंक खाते में भुगतान होता है।`,
    actions: [{ label: 'कमाई देखें', href: '/write' }],
  },
  {
    id: 'kyc',
    question: 'KYC में क्या चाहिए?',
    keywords: ['kyc', 'pan', 'आधार', 'digilocker', 'वेरिफ़िकेशन', 'verify'],
    reply:
      'PAN अनिवार्य है और आधार DigiLocker से वैकल्पिक। PAN एन्क्रिप्ट होकर सुरक्षित रहता है, सिर्फ़ अंतिम 4 अक्षर दिखते हैं। 3 गलत कोशिशों के बाद समीक्षा मैन्युअल हो जाती है।',
  },
  {
    id: 'premium',
    question: 'प्रीमियम में क्या मिलता है?',
    keywords: ['प्रीमियम', 'premium', 'सब्सक्रिप्शन', 'subscription', 'ऐड फ्री', 'ad free', 'ads'],
    reply:
      'प्रीमियम सदस्यता में विज्ञापन हट जाते हैं और चुनिंदा अध्याय पहले पढ़ने को मिलते हैं। कॉइन अलग रहते हैं — प्रीमियम से अध्याय अनलॉक नहीं होते।',
    actions: [{ label: 'प्रीमियम देखें', href: '/wallet' }],
  },
  {
    id: 'account',
    question: 'नाम या पासवर्ड कैसे बदलें?',
    keywords: ['पासवर्ड', 'password', 'नाम', 'profile', 'ईमेल', 'account', 'खाता', 'delete'],
    reply:
      'सेटिंग्स → अकाउंट में नाम, भाषा और अवतार बदल सकते हैं। पासवर्ड बदलने के लिए वही पन्ना खोलें। अकाउंट डिलीट करने पर कहानियाँ और कॉइन वापस नहीं मिलते।',
    actions: [{ label: 'सेटिंग्स', href: '/settings' }],
  },
  {
    id: 'publish',
    question: 'कहानी कैसे प्रकाशित करें?',
    keywords: ['लिख', 'publish', 'प्रकाशित', 'कहानी जोड़', 'अध्याय जोड़', 'draft', 'ड्राफ़्ट'],
    reply:
      'लिखें → नई कहानी → शीर्षक, भाषा और श्रेणी चुनें। अध्याय जोड़कर “प्रकाशित करें” दबाएँ। ड्राफ़्ट तब तक छिपा रहता है जब तक आप प्रकाशित न करें।',
    actions: [{ label: 'लेखक डेस्क', href: '/write' }],
  },
  {
    id: 'copyright',
    question: 'कॉपीराइट की शिकायत कैसे करें?',
    keywords: ['कॉपीराइट', 'copyright', 'चोरी', 'plagiarism', 'report', 'शिकायत'],
    reply:
      'कहानी पन्ने पर ⚠ चिह्न से रिपोर्ट करें या grievance@qisso.app पर लिखें। कॉपीराइट शिकायतें 72 घंटे में देखी जाती हैं और सही पाए जाने पर रचना हटा दी जाती है।',
  },
  {
    id: 'membership',
    question: 'मेंबरशिप में क्या मिलता है?',
    keywords: ['मेंबरशिप', 'membership', 'सब्सक्रिप्शन', 'subscription', 'सिल्वर', 'गोल्ड', 'डायमंड', 'tick', 'टिक'],
    reply:
      'तीन मेंबरशिप हैं — सिल्वर ₹99, गोल्ड ₹249 और डायमंड ₹499 प्रति माह। हर मेंबरशिप के साथ टिक मिलता है: सिल्वर, गोल्ड या डायमंड। डायमंड में हर महीने 100 कॉइन भी मिलते हैं।',
    actions: [{ label: 'मेंबरशिप देखें', href: '/membership' }],
  },
  {
    id: 'privacy',
    question: 'संदेशों की प्राइवेसी कैसे बदलें?',
    keywords: ['प्राइवेसी', 'privacy', 'संदेश', 'message', 'चैट', 'chat', 'block', 'ब्लॉक'],
    reply:
      'सेटिंग्स → प्राइवेसी में चुनें कि आपको कौन संदेश भेज सकता है — सभी, सिर्फ़ फ़ॉलोअर या कोई नहीं। अपना भेजा संदेश आप कभी भी हटा सकते हैं; हटाने पर दूसरे को सिर्फ़ “संदेश हटा दिया गया” दिखता है।',
    actions: [{ label: 'प्राइवेसी खोलें', href: '/settings' }],
  },
  {
    id: 'greeting',
    question: 'नमस्ते',
    keywords: ['नमस्ते', 'हैलो', 'hello', 'hi', 'hey', 'namaste'],
    reply:
      'नमस्ते! मैं मीरा हूँ, Qisso की सहायक। कॉइन, प्रीमियम अध्याय, मेंबरशिप, प्राइवेसी या अकाउंट — कुछ भी पूछिए।',
  },
];

const SUGGESTIONS = [
  'कॉइन कैसे खरीदें?',
  'प्रीमियम अध्याय कैसे खुलेगा?',
  'लेखक की कमाई कब निकलेगी?',
  'KYC में क्या चाहिए?',
  'मेंबरशिप में क्या मिलता है?',
  'संदेशों की प्राइवेसी कैसे बदलें?',
  'मेंबरशिप में क्या मिलता है?',
  'संदेशों की प्राइवेसी कैसे बदलें?',
];

export interface SupportAnswer {
  intent: string;
  reply: string;
  actions: SupportAction[];
  suggestions: string[];
  escalate: boolean;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function answerSupport(message: string): SupportAnswer {
  const text = normalize(message);
  let best: { intent: SupportIntent; score: number } | null = null;

  for (const intent of SUPPORT_INTENTS) {
    let score = 0;
    for (const keyword of intent.keywords) {
      if (text.includes(normalize(keyword))) score += keyword.length > 4 ? 2 : 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { intent, score };
  }

  if (!best) {
    return {
      intent: 'unknown',
      reply:
        'इसका जवाब मेरे पास अभी नहीं है। नीचे दिए विषय चुनें, या सहायता टीम को भेजें — हम 24 घंटे में जवाब देते हैं।',
      actions: [{ label: 'सहायता टीम को लिखें', href: 'mailto:support@qisso.app' }],
      suggestions: SUGGESTIONS,
      escalate: true,
    };
  }

  return {
    intent: best.intent.id,
    reply: best.intent.reply,
    actions: best.intent.actions ?? [],
    suggestions: SUGGESTIONS.filter((s) => s !== best.intent.question).slice(0, 3),
    escalate: false,
  };
}
