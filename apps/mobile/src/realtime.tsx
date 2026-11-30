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
import { AppState } from 'react-native';
import { API_URL, api } from './api';
import { useAuth } from './auth';

export interface RealtimeEvent {
  type: string;
  [key: string]: unknown;
}

type Handler = (event: RealtimeEvent) => void;
export type RealtimeStatus = 'connecting' | 'online' | 'offline';

interface RealtimeValue {
  status: RealtimeStatus;
  on: (type: string, handler: Handler) => () => void;
  presence: Record<string, boolean>;
  refreshPresence: (ids: string[]) => void;
}

const RealtimeContext = createContext<RealtimeValue | null>(null);

function socketUrl(ticket: string): string {
  const base = API_URL.replace(/\/$/, '');
  return `${base.replace(/^http/, 'ws')}/realtime?ticket=${encodeURIComponent(ticket)}`;
}

const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/**
 * A server restart drops every socket at once; without jitter they all come back
 * on the same millisecond and the queue that greets them is the outage's sequel.
 */
function backoffDelay(attempt: number): number {
  const base = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!;
  return base * (0.7 + Math.random() * 0.6);
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<RealtimeStatus>('offline');
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const handlers = useRef(new Map<string, Set<Handler>>());
  /** Ids the UI has asked about, so presence can be re-asked after a gap. */
  const watched = useRef(new Set<string>());
  const socket = useRef<WebSocket | null>(null);
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closed = useRef(false);

  const emit = useCallback((event: RealtimeEvent) => {
    if (event.type === 'presence' && typeof event.userId === 'string') {
      const online = Boolean(event.online);
      setPresence((current) => ({ ...current, [event.userId as string]: online }));
    }
    if (event.type === 'ready' && watched.current.size > 0) {
      const ids = [...watched.current].slice(0, 50);
      void api
        .presence(ids)
        .then((result) => setPresence((current) => ({ ...current, ...result })))
        .catch(() => undefined);
    }
    for (const handler of handlers.current.get(event.type) ?? []) handler(event);
  }, []);

  useEffect(() => {
    if (!user) {
      setStatus('offline');
      return;
    }
    closed.current = false;

    const connect = async () => {
      if (closed.current) return;
      setStatus('connecting');
      try {
        const { ticket } = await api.realtimeTicket();
        const ws = new WebSocket(socketUrl(ticket));
        socket.current = ws;
        ws.onopen = () => {
          attempt.current = 0;
          setStatus('online');
        };
        ws.onmessage = (message) => {
          try {
            emit(JSON.parse(String(message.data)) as RealtimeEvent);
          } catch {
            /* ignore an unreadable frame */
          }
        };
        ws.onclose = () => {
          socket.current = null;
          if (closed.current) return;
          setStatus('offline');
          attempt.current += 1;
          timer.current = setTimeout(() => void connect(), backoffDelay(attempt.current));
        };
        ws.onerror = () => ws.close();
      } catch {
        setStatus('offline');
        attempt.current += 1;
        timer.current = setTimeout(() => void connect(), backoffDelay(attempt.current));
      }
    };

    void connect();

    const heartbeat = setInterval(() => {
      if (socket.current?.readyState === 1) socket.current.send(JSON.stringify({ type: 'ping' }));
    }, 25_000);

    // Android and iOS freeze sockets in the background; reconnect on return.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || closed.current) return;
      if (socket.current?.readyState === 1) return;
      if (timer.current) clearTimeout(timer.current);
      attempt.current = 0;
      void connect();
    });

    return () => {
      closed.current = true;
      clearInterval(heartbeat);
      subscription.remove();
      if (timer.current) clearTimeout(timer.current);
      socket.current?.close();
      socket.current = null;
      setStatus('offline');
    };
  }, [emit, user]);

  const on = useCallback((type: string, handler: Handler) => {
    const set = handlers.current.get(type) ?? new Set<Handler>();
    set.add(handler);
    handlers.current.set(type, set);
    return () => {
      set.delete(handler);
    };
  }, []);

  const refreshPresence = useCallback((ids: string[]) => {
    const wanted = ids.filter(Boolean).slice(0, 50);
    if (wanted.length === 0) return;
    wanted.forEach((id) => watched.current.add(id));
    void api
      .presence(wanted)
      .then((result) => setPresence((current) => ({ ...current, ...result })))
      .catch(() => undefined);
  }, []);

  const value = useMemo<RealtimeValue>(
    () => ({ status, on, presence, refreshPresence }),
    [status, on, presence, refreshPresence],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeValue {
  const value = useContext(RealtimeContext);
  if (!value) throw new Error('useRealtime must be used inside RealtimeProvider');
  return value;
}
