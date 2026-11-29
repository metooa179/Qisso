declare global {
  interface Window {
    adsbygoogle?: { loaded?: boolean } & Array<Record<string, unknown>>;
  }
}

const SOURCE = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js';

let pending: Promise<boolean> | null = null;

/**
 * Injects the AdSense library once per page. The `<ins>` slots stay empty until
 * it loads, so every slot waits on this instead of pushing to a queue nobody
 * drains. Resolves false when the browser or an extension blocked the script.
 */
export function loadAdsense(client: string): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false);
  if (window.adsbygoogle?.loaded) return Promise.resolve(true);
  if (pending) return pending;

  pending = new Promise<boolean>((resolve) => {
    const script = document.createElement('script');
    script.src = `${SOURCE}?client=${encodeURIComponent(client)}`;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve(true);
    script.onerror = () => {
      // Let the next slot retry: an offline reader should not lose ads forever.
      pending = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return pending;
}

/** Asks AdSense to fill one mounted slot. Each `<ins>` needs exactly one call. */
export function fillAdSlot(): void {
  try {
    (window.adsbygoogle = window.adsbygoogle ?? []).push({});
  } catch {
    /* the library is not ready yet; AdSense fills the slot when it is */
  }
}
