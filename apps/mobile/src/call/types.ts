/** The small slice of WebRTC the call flow needs, so native and web can differ. */

export interface TrackLike {
  enabled: boolean;
  stop: () => void;
  kind?: string;
}

export interface StreamLike {
  getTracks: () => TrackLike[];
  getAudioTracks: () => TrackLike[];
  getVideoTracks: () => TrackLike[];
  /** Native only: RTCView needs a URL instead of a srcObject. */
  toURL?: () => string;
}

export interface PeerLike {
  onicecandidate: ((event: { candidate: unknown }) => void) | null;
  ontrack: ((event: { streams: StreamLike[] }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  connectionState: string;
  remoteDescription: unknown;
  addTrack: (track: TrackLike, stream: StreamLike) => void;
  createOffer: () => Promise<unknown>;
  createAnswer: () => Promise<unknown>;
  setLocalDescription: (description: unknown) => Promise<void>;
  setRemoteDescription: (description: unknown) => Promise<void>;
  addIceCandidate: (candidate: unknown) => Promise<void>;
  close: () => void;
}

export interface IceServer {
  urls: string;
  username?: string;
  credential?: string;
}

export interface Engine {
  /** False when the device cannot do WebRTC at all; the UI then hides the buttons. */
  isSupported: boolean;
  createPeer: (iceServers: IceServer[]) => PeerLike;
  getUserMedia: (kind: 'AUDIO' | 'VIDEO') => Promise<StreamLike>;
}
