import { RTCView } from 'react-native-webrtc';
import type { StyleProp, ViewStyle } from 'react-native';
import type { StreamLike } from './types';

/** Native video surface: RTCView wants the stream URL, not a srcObject. */
export function CallMedia({
  stream,
  muted,
  style,
}: {
  stream: StreamLike | null;
  muted?: boolean;
  /** Audio-only calls have nothing to render on native; RTCView plays the sound. */
  video?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  if (!stream?.toURL) return null;
  return (
    <RTCView
      streamURL={stream.toURL()}
      style={style}
      objectFit="cover"
      mirror={!muted}
      zOrder={muted ? 0 : 1}
    />
  );
}
