import { READER_POLICY, type ReaderPolicy } from '@qisso/shared';
import { useEffect, useState } from 'react';
import { api } from './api';

/** The rules the server owns; the bundled defaults cover an offline first paint. */
export const FALLBACK_POLICY: ReaderPolicy = {
  offline: { ...READER_POLICY.offline },
  copy: { ...READER_POLICY.copy },
};

let cached: ReaderPolicy | null = null;

export function useReaderPolicy(): ReaderPolicy {
  const [policy, setPolicy] = useState<ReaderPolicy>(cached ?? FALLBACK_POLICY);

  useEffect(() => {
    if (cached) return;
    void api
      .readerPolicy()
      .then((next) => {
        cached = next;
        setPolicy(next);
      })
      .catch(() => {
        /* offline: the bundled defaults are what the server would have sent */
      });
  }, []);

  return policy;
}
