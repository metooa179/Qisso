import { createElement, useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { StreamLike } from './types';

/**
 * The mobile-web export is a real browser, so the media element is a real one.
 * `video` false renders a hidden audio element, which is how a voice call is heard.
 */
export function CallMedia({
  stream,
  muted,
  video = true,
  style,
}: {
  stream: StreamLike | null;
  muted?: boolean;
  video?: boolean;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLMediaElement | null>(null);

  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream as unknown as MediaStream;
      void ref.current.play().catch(() => undefined);
    }
  }, [stream]);

  return createElement(video ? 'video' : 'audio', {
    ref,
    autoPlay: true,
    playsInline: true,
    muted: Boolean(muted),
    style: video ? style : { display: 'none' },
  });
}
