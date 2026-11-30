import { config } from '../../config.js';

export interface TranslationResult {
  text: string;
  provider: 'google' | 'bhashini' | 'mock';
}

export function translateConfigured(): boolean {
  if (config.translate.provider === 'google') return Boolean(config.translate.googleApiKey);
  if (config.translate.provider === 'bhashini') {
    return Boolean(
      config.translate.bhashini.apiKey &&
        config.translate.bhashini.userId &&
        config.translate.bhashini.pipelineId,
    );
  }
  return false;
}

async function viaGoogle(text: string, source: string, target: string): Promise<TranslationResult> {
  const url = new URL('https://translation.googleapis.com/language/translate/v2');
  url.searchParams.set('key', config.translate.googleApiKey ?? '');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: [text], source, target, format: 'text' }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    data?: { translations?: { translatedText: string }[] };
    error?: { message?: string };
  };
  const translated = payload.data?.translations?.[0]?.translatedText;
  if (!response.ok || !translated) {
    throw new Error(`Google translate failed: ${payload.error?.message ?? response.status}`);
  }
  return { text: translated, provider: 'google' };
}

async function viaBhashini(text: string, source: string, target: string): Promise<TranslationResult> {
  const { userId, apiKey, pipelineId } = config.translate.bhashini;
  const response = await fetch('https://dhruva-api.bhashini.gov.pk/services/inference', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: apiKey ?? '', userID: userId ?? '' },
    body: JSON.stringify({
      pipelineTasks: [
        {
          taskType: 'translation',
          config: {
            language: { sourceLanguage: source, targetLanguage: target },
            serviceId: pipelineId,
          },
        },
      ],
      inputData: { input: [{ source: text }] },
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    pipelineResponse?: { output?: { target?: string }[] }[];
  };
  const translated = payload.pipelineResponse?.[0]?.output?.[0]?.target;
  if (!response.ok || !translated) {
    throw new Error(`Bhashini translate failed: ${response.status}`);
  }
  return { text: translated, provider: 'bhashini' };
}

/**
 * Translates one blob of text. Outside production, an unconfigured provider
 * returns the source marked with the target locale so the UI flow stays testable.
 */
export async function translateText(
  text: string,
  source: string,
  target: string,
): Promise<TranslationResult> {
  if (config.translate.provider === 'google' && translateConfigured()) {
    return viaGoogle(text, source, target);
  }
  if (config.translate.provider === 'bhashini' && translateConfigured()) {
    return viaBhashini(text, source, target);
  }
  if (config.isProduction) {
    throw new Error('No translation provider configured: set TRANSLATE_PROVIDER and its key');
  }
  return { text, provider: 'mock' };
}
