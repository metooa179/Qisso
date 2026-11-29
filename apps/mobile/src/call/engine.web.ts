import type { Engine, PeerLike, StreamLike } from './types';

/** The mobile-web export runs in a browser, so it uses the browser's own WebRTC. */
export const engine: Engine = {
  isSupported:
    typeof globalThis.RTCPeerConnection === 'function' &&
    Boolean(globalThis.navigator?.mediaDevices),
  createPeer(iceServers) {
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
          ? (event) => {
              if (event.candidate) handler({ candidate: event.candidate.toJSON() });
            }
          : null;
      },
      set ontrack(handler: ((event: { streams: StreamLike[] }) => void) | null) {
        peer.ontrack = handler
          ? (event) => handler({ streams: event.streams as unknown as MediaStream[] })
          : null;
      },
      set onconnectionstatechange(handler: (() => void) | null) {
        peer.onconnectionstatechange = handler as never;
      },
      addTrack(track, stream) {
        peer.addTrack(track as unknown as MediaStreamTrack, stream as unknown as MediaStream);
      },
      createOffer: () => peer.createOffer() as Promise<unknown>,
      createAnswer: () => peer.createAnswer() as Promise<unknown>,
      setLocalDescription: async (description) => {
        await peer.setLocalDescription(description as RTCSessionDescriptionInit);
      },
      setRemoteDescription: async (description) => {
        await peer.setRemoteDescription(description as RTCSessionDescriptionInit);
      },
      addIceCandidate: async (candidate) => {
        await peer.addIceCandidate(candidate as RTCIceCandidateInit);
      },
      close: () => peer.close(),
    } satisfies PeerLike;
  },
  async getUserMedia(kind) {
    return (await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: kind === 'VIDEO' ? { facingMode: 'user' } : false,
    })) as unknown as MediaStream;
  },
};
