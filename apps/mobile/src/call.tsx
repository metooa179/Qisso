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
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { CallConfigView, CallKind, CallView } from '@qisso/shared';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { CallMedia } from './call/CallMedia';
import { engine } from './call/engine';
import type { PeerLike, StreamLike } from './call/types';
import { usePrefs } from './prefs';
import { useRealtime, type RealtimeEvent } from './realtime';
import { colors, radius, space, type } from './theme';

type Phase = 'idle' | 'outgoing' | 'incoming' | 'active' | 'ended';

interface CallValue {
  call: CallView | null;
  phase: Phase;
  supported: boolean;
  error: string;
  start: (peerId: string, kind: CallKind, roomId?: string) => Promise<void>;
  answer: () => Promise<void>;
  decline: () => Promise<void>;
  hangup: () => Promise<void>;
}

const CallContext = createContext<CallValue | null>(null);

/** Same flow as the web client: the server introduces, the devices talk directly. */
export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { on } = useRealtime();
  const { t } = usePrefs();

  const [call, setCall] = useState<CallView | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [localStream, setLocalStream] = useState<StreamLike | null>(null);
  const [remoteStream, setRemoteStream] = useState<StreamLike | null>(null);

  const peer = useRef<PeerLike | null>(null);
  const stream = useRef<StreamLike | null>(null);
  const queuedIce = useRef<unknown[]>([]);
  const config = useRef<CallConfigView | null>(null);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callRef = useRef<CallView | null>(null);
  const phaseRef = useRef<Phase>('idle');

  const setPhaseBoth = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const stopMedia = useCallback(() => {
    if (ringTimer.current) {
      clearTimeout(ringTimer.current);
      ringTimer.current = null;
    }
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setLocalStream(null);
    peer.current?.close();
    peer.current = null;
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

  const sendSignal = useCallback(async (signalType: 'offer' | 'answer' | 'ice', payload: unknown) => {
    const current = callRef.current;
    if (!current) return;
    try {
      await api.sendCallSignal(current.id, { type: signalType, payload });
    } catch {
      /* the peer may already be gone; the next event cleans up */
    }
  }, []);

  const buildPeer = useCallback(async () => {
    const current = callRef.current;
    if (!current) return null;
    if (peer.current) return peer.current;
    const settings = config.current ?? (await api.callConfig());
    config.current = settings;

    const next = engine.createPeer(settings.iceServers);
    peer.current = next;
    next.onicecandidate = (event) => {
      if (event.candidate) void sendSignal('ice', event.candidate);
    };
    next.ontrack = (event) => {
      const [remote] = event.streams;
      if (remote) setRemoteStream(remote);
    };
    next.onconnectionstatechange = () => {
      if (next.connectionState === 'failed') finish(callRef.current, t('callFailed'));
    };
    stream.current?.getTracks().forEach((track) => next.addTrack(track, stream.current!));
    return next;
  }, [finish, sendSignal, t]);

  const capture = useCallback(
    async (kind: CallKind) => {
      if (stream.current) return stream.current;
      try {
        const media = await engine.getUserMedia(kind);
        stream.current = media;
        setLocalStream(media);
        setCameraOn(kind === 'VIDEO');
        return media;
      } catch {
        throw new Error(t('callMicDenied'));
      }
    },
    [t],
  );

  const start = useCallback(
    async (peerId: string, kind: CallKind, roomId?: string) => {
      if (phaseRef.current !== 'idle') return;
      if (!engine.isSupported) {
        setError(t('callUnavailable'));
        return;
      }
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
        ringTimer.current = setTimeout(() => {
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
      void api.declineCall(current.id).catch(() => undefined);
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

  const dismiss = useCallback(() => {
    callRef.current = null;
    setCall(null);
    setError('');
    setPhaseBoth('idle');
  }, [setPhaseBoth]);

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

  useEffect(() => {
    void api
      .callConfig()
      .then((settings) => {
        config.current = settings;
      })
      .catch(() => undefined);
  }, []);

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
      ringTimer.current = setTimeout(() => {
        if (phaseRef.current !== 'incoming') return;
        void api.endCall(incoming.id).catch(() => undefined);
        finish(incoming, t('callMissed'));
      }, (config.current?.ringSeconds ?? 45) * 1000);
    });

    const offAnswered = on('call.answered', async (event: RealtimeEvent) => {
      const current = callRef.current;
      const answered = event.call as CallView | undefined;
      if (!current || !answered || answered.id !== current.id) return;
      if (ringTimer.current) clearTimeout(ringTimer.current);
      callRef.current = answered;
      setCall(answered);
      setPhaseBoth('active');
      try {
        const next = await buildPeer();
        if (!next) return;
        const offer = await next.createOffer();
        await next.setLocalDescription(offer);
        await sendSignal('offer', offer);
      } catch {
        setError(t('callFailed'));
      }
    });

    const offSignal = on('call.signal', async (event: RealtimeEvent) => {
      const current = callRef.current;
      if (!current || event.callId !== current.id) return;
      try {
        const next = await buildPeer();
        if (!next) return;
        if (event.signalType === 'offer') {
          await next.setRemoteDescription(event.payload);
          const reply = await next.createAnswer();
          await next.setLocalDescription(reply);
          await sendSignal('answer', reply);
          for (const candidate of queuedIce.current) await next.addIceCandidate(candidate);
          queuedIce.current = [];
          return;
        }
        if (event.signalType === 'answer') {
          await next.setRemoteDescription(event.payload);
          for (const candidate of queuedIce.current) await next.addIceCandidate(candidate);
          queuedIce.current = [];
          return;
        }
        if (event.signalType === 'ice') {
          if (next.remoteDescription) await next.addIceCandidate(event.payload);
          else queuedIce.current.push(event.payload);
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

  useEffect(() => stopMedia, [stopMedia]);

  const value = useMemo<CallValue>(
    () => ({ call, phase, supported: engine.isSupported, error, start, answer, decline, hangup }),
    [answer, call, decline, error, hangup, phase, start],
  );

  const showVideo = call?.kind === 'VIDEO' && phase !== 'ended';

  return (
    <CallContext.Provider value={value}>
      {children}
      <Modal visible={phase !== 'idle' && Boolean(call)} animationType="fade" transparent={false}>
        <View style={styles.screen}>
          {showVideo && <CallMedia stream={remoteStream} style={styles.remote} />}
          {showVideo && <CallMedia stream={localStream} muted style={styles.local} />}
          {call && !showVideo && <CallMedia stream={remoteStream} muted={false} video={false} />}

          <View style={styles.body}>
            <View style={styles.avatar}>
              <Text style={styles.initial}>{call?.peer.displayName.slice(0, 1).toUpperCase()}</Text>
            </View>
            <Text style={styles.name}>{call?.peer.displayName}</Text>
            <Text style={styles.status}>
              {phase === 'incoming'
                ? call?.kind === 'VIDEO'
                  ? t('callIncomingVideo', { name: call?.peer.displayName ?? '' })
                  : t('callIncoming', { name: call?.peer.displayName ?? '' })
                : phase === 'outgoing'
                  ? t('callRinging')
                  : phase === 'active'
                    ? t('callActive')
                    : error || t('callEnded')}
            </Text>
            {Boolean(error) && phase !== 'ended' && <Text style={styles.error}>{error}</Text>}

            <View style={styles.actions}>
              {phase === 'incoming' && (
                <>
                  <Pressable onPress={() => void decline()} style={[styles.round, styles.danger]}>
                    <Text style={styles.actionText}>✕</Text>
                  </Pressable>
                  <Pressable onPress={() => void answer()} style={[styles.round, styles.good]}>
                    <Text style={styles.actionText}>✓</Text>
                  </Pressable>
                </>
              )}

              {phase === 'active' && (
                <>
                  <Pressable
                    onPress={toggleMute}
                    style={[styles.round, muted ? styles.danger : styles.neutral]}
                  >
                    <Text style={styles.actionText}>{muted ? '🔇' : '🎙'}</Text>
                  </Pressable>
                  {call?.kind === 'VIDEO' && (
                    <Pressable
                      onPress={toggleCamera}
                      style={[styles.round, cameraOn ? styles.neutral : styles.danger]}
                    >
                      <Text style={styles.actionText}>{cameraOn ? '📹' : '🚫'}</Text>
                    </Pressable>
                  )}
                  <Pressable onPress={() => void hangup()} style={[styles.round, styles.danger]}>
                    <Text style={styles.actionText}>✕</Text>
                  </Pressable>
                </>
              )}

              {phase === 'outgoing' && (
                <Pressable onPress={() => void hangup()} style={[styles.round, styles.danger]}>
                  <Text style={styles.actionText}>✕</Text>
                </Pressable>
              )}

              {phase === 'ended' && (
                <Pressable onPress={dismiss} style={[styles.round, styles.neutral]}>
                  <Text style={styles.actionText}>{t('close')}</Text>
                </Pressable>
              )}
            </View>

            <Text style={styles.note}>{t('callSecureNote')}</Text>
          </View>
        </View>
      </Modal>
    </CallContext.Provider>
  );
}

export function useCall(): CallValue {
  const value = useContext(CallContext);
  if (!value) throw new Error('useCall must be used inside CallProvider');
  return value;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  remote: { ...StyleSheet.absoluteFillObject },
  local: {
    position: 'absolute',
    right: space(4),
    bottom: space(45),
    width: 96,
    height: 132,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space(6) },
  avatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.lineStrong,
  },
  initial: { ...type.display, color: colors.white },
  name: { ...type.title, color: colors.white, marginTop: space(4) },
  status: { ...type.body, color: colors.textSoft, marginTop: space(1) },
  error: { ...type.caption, color: colors.coral, marginTop: space(1) },
  actions: { flexDirection: 'row', gap: space(4), marginTop: space(8) },
  round: {
    minWidth: 56,
    height: 56,
    paddingHorizontal: space(4),
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  danger: { backgroundColor: colors.danger },
  good: { backgroundColor: colors.leaf },
  neutral: { backgroundColor: 'rgba(255,255,255,0.12)' },
  actionText: { ...type.title, color: colors.white },
  note: { ...type.caption, color: colors.dim, marginTop: space(8), textAlign: 'center' },
});
