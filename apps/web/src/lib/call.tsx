import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { CallConfigView, CallKind, CallView } from '@qisso/shared';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { usePrefs } from './prefs';
import { useRealtime, type RealtimeEvent } from './realtime';

type Phase = 'idle' | 'outgoing' | 'incoming' | 'active' | 'ended';

interface CallValue {
  call: CallView | null;
  phase: Phase;
  error: string;
  muted: boolean;
  cameraOn: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  start: (peerId: string, kind: CallKind, roomId?: string) => Promise<void>;
  answer: () => Promise<void>;
  decline: () => Promise<void>;
  hangup: () => Promise<void>;
  toggleMute: () => void;
  toggleCamera: () => void;
  dismiss: () => void;
}

const CallContext = createContext<CallValue | null>(null);

/**
 * Voice and video calls. The server only introduces the two browsers; audio and
 * video flow peer to peer over DTLS-SRTP and never touch our disk.
 */
export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { on } = useRealtime();
  const { t } = usePrefs();

  const [call, setCall] = useState<CallView | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const pc = useRef<RTCPeerConnection | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const queuedIce = useRef<RTCIceCandidateInit[]>([]);
  const config = useRef<CallConfigView | null>(null);
  const ringTimer = useRef<number | null>(null);
  const callRef = useRef<CallView | null>(null);
  const phaseRef = useRef<Phase>('idle');

  const setPhaseBoth = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const stopMedia = useCallback(() => {
    if (ringTimer.current) {
      window.clearTimeout(ringTimer.current);
      ringTimer.current = null;
    }
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setLocalStream(null);
    pc.current?.close();
    pc.current = null;
    queuedIce.current = [];
    setRemoteStream(null);
    setMuted(false);
    setCameraOn(true);
  }, []);

  const finish = useCallback(
    (next: CallView | null, message = '') => {
      stopMedia();
      setCall(next);
      setError(message);
      setPhaseBoth(next ? 'ended' : 'idle');
    },
    [setPhaseBoth, stopMedia],
  );

  const sendSignal = useCallback(async (type: 'offer' | 'answer' | 'ice', payload: unknown) => {
    const current = callRef.current;
    if (!current) return;
    try {
      await api.sendCallSignal(current.id, { type, payload });
    } catch {
      /* the call may have ended on the other side; the next event cleans up */
    }
  }, []);

  const buildPeer = useCallback(async () => {
    const current = callRef.current;
    if (!current || pc.current) return pc.current;
    const settings = config.current ?? (await api.callConfig());
    config.current = settings;

    const peer = new RTCPeerConnection({ iceServers: settings.iceServers });
    pc.current = peer;
    peer.onicecandidate = (event) => {
      if (event.candidate) void sendSignal('ice', event.candidate.toJSON());
    };
    peer.ontrack = (event) => {
      const [remote] = event.streams;
      if (remote) setRemoteStream(remote);
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed') finish(callRef.current, t('callFailed'));
    };

    stream.current?.getTracks().forEach((track) => peer.addTrack(track, stream.current!));
    return peer;
  }, [finish, sendSignal, t]);

  const capture = useCallback(
    async (kind: CallKind) => {
      if (stream.current) return stream.current;
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: kind === 'VIDEO' ? { facingMode: 'user' } : false,
        });
        stream.current = media;
        setLocalStream(media);
        setCameraOn(kind === 'VIDEO');
        return media;
      } catch (err) {
        const denied =
          err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
        throw new Error(denied ? t('callMicDenied') : t('callUnavailable'));
      }
    },
    [t],
  );

  const start = useCallback(
    async (peerId: string, kind: CallKind, roomId?: string) => {
      if (phaseRef.current !== 'idle') return;
      setError('');
      try {
        const settings = config.current ?? (await api.callConfig());
        config.current = settings;
        if (!settings.enabled) {
          setError(t('callsDisabled'));
          return;
        }
        await capture(kind);
        const { call: created } = await api.startCall({ calleeId: peerId, kind, roomId });
        callRef.current = created;
        setCall(created);
        setPhaseBoth('outgoing');

        ringTimer.current = window.setTimeout(() => {
          if (phaseRef.current !== 'outgoing') return;
          void api.endCall(created.id).catch(() => undefined);
          finish(created, t('callNoAnswer'));
        }, settings.ringSeconds * 1000);
      } catch (err) {
        stopMedia();
        setPhaseBoth('idle');
        setError(errorMessage(err));
      }
    },
    [capture, finish, setPhaseBoth, stopMedia, t],
  );

  const answer = useCallback(async () => {
    const current = callRef.current;
    if (!current || phaseRef.current !== 'incoming') return;
    try {
      await capture(current.kind);
      const answered = await api.answerCall(current.id);
      callRef.current = answered;
      setCall(answered);
      setPhaseBoth('active');
      await buildPeer();
    } catch (err) {
      setError(errorMessage(err));
      await api.declineCall(current.id).catch(() => undefined);
      finish(current, errorMessage(err));
    }
  }, [buildPeer, capture, finish, setPhaseBoth]);

  const decline = useCallback(async () => {
    const current = callRef.current;
    if (!current) return;
    await api.declineCall(current.id).catch(() => undefined);
    finish(current, t('callDeclinedByPeer'));
  }, [finish, t]);

  const hangup = useCallback(async () => {
    const current = callRef.current;
    if (!current) return;
    await api.endCall(current.id).catch(() => undefined);
    finish(current, t('callEnded'));
  }, [finish, t]);

  const toggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      (stream.current?.getAudioTracks() ?? []).forEach((track) => (track.enabled = !next));
      return next;
    });
  }, []);

  const toggleCamera = useCallback(() => {
    const video = stream.current?.getVideoTracks() ?? [];
    if (video.length === 0) return;
    setCameraOn((current) => {
      const next = !current;
      video.forEach((track) => (track.enabled = next));
      return next;
    });
  }, []);

  const dismiss = useCallback(() => {
    callRef.current = null;
    setCall(null);
    setError('');
    setPhaseBoth('idle');
  }, [setPhaseBoth]);

  useEffect(() => {
    void api
      .callConfig()
      .then((settings) => {
        config.current = settings;
      })
      .catch(() => undefined);
  }, []);

  // A new socket after a reconnect must not leave a ringing call orphaned.
  useEffect(() => {
    const offRing = on('call.ring', (event: RealtimeEvent) => {
      const incoming = event.call as CallView | undefined;
      if (!incoming) return;
      if (phaseRef.current !== 'idle') {
        void api.declineCall(incoming.id).catch(() => undefined);
        return;
      }
      callRef.current = incoming;
      setCall(incoming);
      setError('');
      setPhaseBoth('incoming');
      ringTimer.current = window.setTimeout(() => {
        if (phaseRef.current !== 'incoming') return;
        void api.endCall(incoming.id).catch(() => undefined);
        finish(incoming, t('callMissed'));
      }, (config.current?.ringSeconds ?? 45) * 1000);
    });

    const offAnswered = on('call.answered', async (event: RealtimeEvent) => {
      const current = callRef.current;
      const answered = event.call as CallView | undefined;
      if (!current || !answered || answered.id !== current.id) return;
      if (ringTimer.current) window.clearTimeout(ringTimer.current);
      callRef.current = answered;
      setCall(answered);
      setPhaseBoth('active');
      try {
        const peer = await buildPeer();
        if (!peer) return;
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        await sendSignal('offer', offer);
      } catch {
        setError(t('callFailed'));
      }
    });

    const offSignal = on('call.signal', async (event: RealtimeEvent) => {
      const current = callRef.current;
      if (!current || event.callId !== current.id) return;
      try {
        const peer = await buildPeer();
        if (!peer) return;
        const payload = event.payload as RTCSessionDescriptionInit | RTCIceCandidateInit;

        if (event.signalType === 'offer') {
          await peer.setRemoteDescription(payload as RTCSessionDescriptionInit);
          const reply = await peer.createAnswer();
          await peer.setLocalDescription(reply);
          await sendSignal('answer', reply);
          for (const candidate of queuedIce.current) await peer.addIceCandidate(candidate);
          queuedIce.current = [];
          return;
        }
        if (event.signalType === 'answer') {
          await peer.setRemoteDescription(payload as RTCSessionDescriptionInit);
          for (const candidate of queuedIce.current) await peer.addIceCandidate(candidate);
          queuedIce.current = [];
          return;
        }
        if (event.signalType === 'ice') {
          const candidate = payload as RTCIceCandidateInit;
          if (peer.remoteDescription) await peer.addIceCandidate(candidate);
          else queuedIce.current.push(candidate);
        }
      } catch {
        setError(t('callFailed'));
      }
    });

    const offDeclined = on('call.declined', (event: RealtimeEvent) => {
      const ended = event.call as CallView | undefined;
      if (!ended || ended.id !== callRef.current?.id) return;
      finish(ended, t('callDeclinedByPeer'));
    });

    const offEnded = on('call.ended', (event: RealtimeEvent) => {
      const ended = event.call as CallView | undefined;
      if (!ended || ended.id !== callRef.current?.id) return;
      finish(ended, event.reason === 'ADMIN' ? t('callAdminEnded') : t('callEnded'));
    });

    return () => {
      offRing();
      offAnswered();
      offSignal();
      offDeclined();
      offEnded();
    };
  }, [buildPeer, finish, on, sendSignal, setPhaseBoth, t]);

  useEffect(() => {
    return () => stopMedia();
  }, [stopMedia]);

  // Leaving the tab mid-call should not leave the other person talking to a ghost.
  useEffect(() => {
    if (phase !== 'active' && phase !== 'outgoing' && phase !== 'incoming') return;
    const leave = () => {
      const current = callRef.current;
      if (!current) return;
      void api.endCall(current.id).catch(() => undefined);
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [phase]);

  const value = useMemo<CallValue>(
    () => ({
      call,
      phase,
      error,
      muted,
      cameraOn,
      localStream,
      remoteStream,
      start,
      answer,
      decline,
      hangup,
      toggleMute,
      toggleCamera,
      dismiss,
    }),
    [
      answer,
      call,
      cameraOn,
      decline,
      dismiss,
      error,
      hangup,
      localStream,
      muted,
      phase,
      remoteStream,
      start,
      toggleCamera,
      toggleMute,
    ],
  );

  return (
    <CallContext.Provider value={value}>
      {children}
      {user && <CallOverlay />}
    </CallContext.Provider>
  );
}

export function useCall(): CallValue {
  const value = useContext(CallContext);
  if (!value) throw new Error('useCall must be used inside CallProvider');
  return value;
}

function CallOverlay() {
  const { t } = usePrefs();
  const { call, phase, error, muted, cameraOn, localStream, remoteStream, answer, decline, hangup, toggleMute, toggleCamera, dismiss } = useCall();
  const localRef = useRef<HTMLVideoElement | null>(null);
  const remoteRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (localRef.current && localStream) localRef.current.srcObject = localStream;
  }, [localStream, phase]);

  useEffect(() => {
    if (!remoteStream) return;
    if (remoteRef.current) remoteRef.current.srcObject = remoteStream;
    // Audio-only calls have no visible video element to carry the sound.
    if (audioRef.current) audioRef.current.srcObject = remoteStream;
  }, [remoteStream, phase]);

  if (phase === 'idle' || !call) return null;

  const status =
    phase === 'incoming'
      ? call.kind === 'VIDEO'
        ? t('callIncomingVideo', { name: call.peer.displayName })
        : t('callIncoming', { name: call.peer.displayName })
      : phase === 'outgoing'
        ? t('callRinging')
        : phase === 'active'
          ? t('callActive')
          : error || t('callEnded');

  const showVideo = call.kind === 'VIDEO' && phase !== 'ended';

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-night-950/95 px-5 text-center backdrop-blur">
      {showVideo && (
        <video
          ref={remoteRef}
          autoPlay
          playsInline
          className="absolute inset-0 h-full w-full object-cover opacity-60"
        />
      )}
      {showVideo && cameraOn && (
        <video
          ref={localRef}
          autoPlay
          playsInline
          muted
          className="absolute bottom-24 right-4 h-32 w-24 rounded-2xl border border-white/20 object-cover"
        />
      )}

      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      <div className="relative z-10 flex flex-col items-center">
        <div className="grid h-24 w-24 place-items-center rounded-full bg-ink-700 text-3xl font-semibold text-white">
          {call.peer.displayName.slice(0, 1).toUpperCase()}
        </div>
        <p className="mt-4 text-lg font-semibold text-white">{call.peer.displayName}</p>
        <p className="mt-1 text-sm text-ink-300">{status}</p>
        {error && phase !== 'ended' && <p className="mt-2 text-xs text-coral-400">{error}</p>}

        <div className="mt-8 flex items-center gap-3">
          {phase === 'incoming' && (
            <>
              <button onClick={() => void decline()} className="grid h-14 w-14 place-items-center rounded-full bg-coral-500 text-white" aria-label={t('callDecline')}>
                ✕
              </button>
              <button onClick={() => void answer()} className="grid h-14 w-14 place-items-center rounded-full bg-emerald-500 text-white" aria-label={t('callAnswer')}>
                ✓
              </button>
            </>
          )}

          {phase === 'active' && (
            <>
              <button
                onClick={toggleMute}
                className={`grid h-12 w-12 place-items-center rounded-full ${muted ? 'bg-coral-500 text-white' : 'bg-white/10 text-white'}`}
                aria-label={muted ? t('callUnmute') : t('callMute')}
              >
                {muted ? '🔇' : '🎙'}
              </button>
              {call.kind === 'VIDEO' && (
                <button
                  onClick={toggleCamera}
                  className={`grid h-12 w-12 place-items-center rounded-full ${cameraOn ? 'bg-white/10 text-white' : 'bg-coral-500 text-white'}`}
                  aria-label={cameraOn ? t('callCameraOff') : t('callCameraOn')}
                >
                  {cameraOn ? '📹' : '🚫'}
                </button>
              )}
              <button onClick={() => void hangup()} className="grid h-14 w-14 place-items-center rounded-full bg-coral-500 text-white" aria-label={t('callEnd')}>
                ✕
              </button>
            </>
          )}

          {phase === 'outgoing' && (
            <button onClick={() => void hangup()} className="grid h-14 w-14 place-items-center rounded-full bg-coral-500 text-white" aria-label={t('callEnd')}>
              ✕
            </button>
          )}

          {phase === 'ended' && (
            <button onClick={dismiss} className="btn-primary px-5 py-2 text-sm">
              {t('close')}
            </button>
          )}
        </div>

        <p className="mt-8 max-w-xs text-[11px] text-ink-400">{t('callSecureNote')}</p>
      </div>
    </div>
  );
}
