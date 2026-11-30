import { COIN_PACKS, DEFAULT_LOCALE, ECONOMY, type BotLocale } from '@qisso/shared';
import { BOT_SCRIPTS, type BotActionKind, type BotIntentId, type BotScript } from './supportCopy.js';

export interface SupportAction {
  label: string;
  href: string;
}

export interface SupportIntent {
  id: Exclude<BotIntentId, 'greeting'>;
  keywords: string[];
  action?: BotActionKind;
}

const ACTION_HREF: Record<BotActionKind, string> = {
  wallet: '/wallet',
  write: '/write',
  settings: '/settings',
  membership: '/membership',
  support: 'mailto:support@qisso.app',
};

/**
 * Rule-based knowledge base for the in-app helper. Matching runs on Hindi and
 * English words plus every localized chip Meera offers, so a reader who taps a
 * Tamil suggestion always lands on the matching answer.
 */
export const SUPPORT_INTENTS: SupportIntent[] = [
  {
    id: 'coins',
    keywords: ['कॉइन', 'coin', 'सिक्के', 'पैसे डाल', 'recharge', 'टॉप अप', 'topup', 'खरीद', 'buy'],
    action: 'wallet',
  },
  {
    id: 'unlock',
    keywords: ['अनलॉक', 'unlock', 'प्रीमियम अध्याय', 'लॉक', 'locked', 'खोल', 'chapter'],
  },
  {
    id: 'refund',
    keywords: ['रिफंड', 'refund', 'वापस', 'गलत कट', 'पैसे कट गए', 'double', 'दो बार', 'charge'],
    action: 'wallet',
  },
  {
    id: 'payout',
    keywords: ['पेआउट', 'payout', 'कमाई', 'earning', 'निकासी', 'बैंक', 'withdraw'],
    action: 'write',
  },
  {
    id: 'kyc',
    keywords: ['kyc', 'pan', 'आधार', 'digilocker', 'वेरिफ़िकेशन', 'verify'],
  },
  {
    id: 'premium',
    keywords: [
      'प्रीमियम',
      'premium',
      'सब्सक्रिप्शन',
      'subscription',
      'ऐड फ्री',
      'ad free',
      'ads',
      'विज्ञापन',
    ],
    action: 'membership',
  },
  {
    id: 'account',
    keywords: ['पासवर्ड', 'password', 'नाम', 'profile', 'ईमेल', 'account', 'खाता', 'delete'],
    action: 'settings',
  },
  {
    id: 'publish',
    keywords: ['लिख', 'publish', 'प्रकाशित', 'कहानी जोड़', 'अध्याय जोड़', 'draft', 'ड्राफ़्ट'],
    action: 'write',
  },
  {
    id: 'copyright',
    keywords: ['कॉपीराइट', 'copyright', 'चोरी', 'plagiarism', 'report', 'शिकायत'],
  },
  {
    id: 'membership',
    keywords: ['मेंबरशिप', 'membership', 'सिल्वर', 'गोल्ड', 'डायमंड', 'tick', 'टिक'],
    action: 'membership',
  },
  {
    id: 'privacy',
    keywords: ['प्राइवेसी', 'privacy', 'संदेश', 'message', 'चैट', 'chat', 'block', 'ब्लॉक'],
    action: 'settings',
  },
];

export interface SupportAnswer {
  intent: string;
  locale: BotLocale;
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

const SCRIPTS = Object.values(BOT_SCRIPTS);

const CHIP_KEYWORDS = new Map<SupportIntent['id'], string[]>(
  SUPPORT_INTENTS.map((intent) => [
    intent.id,
    SCRIPTS.map((script) => script.questions[intent.id]).filter(Boolean),
  ]),
);

const GREETINGS = ['नमस्ते', 'हैलो', 'hello', 'hi', 'hey', 'namaste', 'नमस्कार'];

function scriptFor(locale?: BotLocale): BotScript {
  return (locale && BOT_SCRIPTS[locale]) || BOT_SCRIPTS.hi;
}

function fill(text: string): string {
  return text
    .replace(
      '{packs}',
      COIN_PACKS.map((pack) => `${pack.coins} · ₹${pack.priceInPaise / 100}`).join(' | '),
    )
    .replace('{maxPrice}', String(ECONOMY.maxChapterPrice))
    .replace('{share}', String(ECONOMY.authorShareBps / 100));
}

export function answerSupport(message: string, locale?: BotLocale): SupportAnswer {
  const script = scriptFor(locale);
  const answerLocale = (locale && BOT_SCRIPTS[locale] ? locale : DEFAULT_LOCALE) as BotLocale;
  const text = normalize(message);

  const suggestions = (exclude?: SupportIntent['id']) =>
    SUPPORT_INTENTS.filter((intent) => intent.id !== exclude)
      .slice(0, 3)
      .map((intent) => script.questions[intent.id]);

  if (GREETINGS.some((word) => text === normalize(word))) {
    return {
      intent: 'greeting',
      locale: answerLocale,
      reply: fill(script.greeting),
      actions: [],
      suggestions: suggestions(),
      escalate: false,
    };
  }

  let best: { intent: SupportIntent; score: number } | null = null;
  for (const intent of SUPPORT_INTENTS) {
    let score = 0;
    const words = [...intent.keywords, ...(CHIP_KEYWORDS.get(intent.id) ?? [])];
    for (const keyword of words) {
      const needle = normalize(keyword);
      if (needle && text.includes(needle)) score += keyword.length > 4 ? 2 : 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { intent, score };
  }

  if (!best) {
    return {
      intent: 'unknown',
      locale: answerLocale,
      reply: fill(script.fallback),
      actions: [{ label: script.actions.support, href: ACTION_HREF.support }],
      suggestions: suggestions(),
      escalate: true,
    };
  }

  return {
    intent: best.intent.id,
    locale: answerLocale,
    reply: fill(script.replies[best.intent.id]),
    actions: best.intent.action
      ? [{ label: script.actions[best.intent.action], href: ACTION_HREF[best.intent.action] }]
      : [],
    suggestions: suggestions(best.intent.id),
    escalate: false,
  };
}

/** FAQ topics in the requested language. */
export function supportTopics(locale?: BotLocale) {
  const script = scriptFor(locale);
  return SUPPORT_INTENTS.map((intent) => ({ id: intent.id, question: script.questions[intent.id] }));
}
