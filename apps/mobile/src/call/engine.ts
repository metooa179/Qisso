import { mediaDevices, RTCPeerConnection, type MediaStream } from 'react-native-webrtc';
import type { Engine, IceServer, PeerLike, StreamLike } from './types';

/**
 * Native calls need `react-native-webrtc`, which is a native module: it works in a
 * dev build or a store build, never in Expo Go. When the module is missing the app
 * says so instead of crashing.
 */
export const engine: Engine = {
  isSupported: typeof RTCPeerConnection === 'function',
  createPeer(iceServers: IceServer[]) {
    const peer = new RTCPeerConnection({ iceServers });
    return {
      get connectionState() {
        return String(peer.connectionState);
      },
      get remoteDescription() {
        return peer.remoteDescription;
      },
      set onicecandidate(handler: ((event: { candidate: unknown }) => void) | null) {
        peer.onicecandidate = handler
          ? (event: { candidate: { toJSON: () => unknown } | null }) => {
              if (event.candidate) handler({ candidate: event.candidate.toJSON() });
            }
          : null;
      },
      set ontrack(handler: ((event: { streams: StreamLike[] }) => void) | null) {
        peer.ontrack = handler
          ? (event: { streams: unknown[] }) =>
              handler({ streams: event.streams as unknown as StreamLike[] })
          : null;
      },
      set onconnectionstatechange(handler: (() => void) | null) {
        peer.onconnectionstatechange = handler as never;
      },
      addTrack(track, stream) {
        peer.addTrack(track as never, stream as unknown as MediaStream);
      },
      createOffer: () => peer.createOffer({}) as Promise<unknown>,
      createAnswer: () => peer.createAnswer() as Promise<unknown>,
      setLocalDescription: async (description) => {
        await peer.setLocalDescription(description as never);
      },
      setRemoteDescription: async (description) => {
        await peer.setRemoteDescription(description as never);
      },
      addIceCandidate: async (candidate) => {
        await peer.addIceCandidate(candidate as never);
      },
      close: () => peer.close(),
    } satisfies PeerLike;
  },
  async getUserMedia(kind) {
    const stream = await mediaDevices.getUserMedia({
      audio: true,
      video: kind === 'VIDEO' ? { facingMode: 'user' } : false,
    });
    return stream as unknown as StreamLike;
  },
};
