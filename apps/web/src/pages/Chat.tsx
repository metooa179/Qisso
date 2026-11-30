import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type {
  ChatContactView,
  ChatMessageView,
  ChatRoomMemberView,
  ChatRoomView,
} from '@qisso/shared';
import { Icon } from '../components/Icon';
import { Avatar, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { ReportButton, ReportDialog } from '../components/ReportDialog';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCall } from '../lib/call';
import { useRealtime, type RealtimeEvent } from '../lib/realtime';
import { formatClock } from '../lib/time';
import { usePrefs } from '../lib/prefs';

const MUTE_CHOICES = [
  { minutes: 60, key: 'groupMuteHour' as const },
  { minutes: 1_440, key: 'groupMuteDay' as const },
  { minutes: 10_080, key: 'groupMuteWeek' as const },
];

/** Group management lives in one drawer so the thread stays the main thing. */
type Panel = 'members' | 'invite' | null;

export function Chat() {
  const { t } = usePrefs();
  const { roomId = '' } = useParams();
  const { user } = useAuth();
  const [room, setRoom] = useState<ChatRoomView | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [draft, setDraft] = useState('');
  /** userId → name of whoever is typing right now; each entry clears itself. */
  const [typingPeers, setTypingPeers] = useState<Record<string, string>>({});
  const [peerReadAt, setPeerReadAt] = useState<string | null>(null);
  const [deliveredIds, setDeliveredIds] = useState<Record<string, true>>({});
  const typingSentAt = useRef(0);
  const typingClear = useRef<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [members, setMembers] = useState<ChatRoomMemberView[] | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [invite, setInvite] = useState<{ code: string; url: string; enabled: boolean } | null>(null);
  const [reportRoom, setReportRoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [contacts, setContacts] = useState<ChatContactView[]>([]);
  const [contactQuery, setContactQuery] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const { on, status, presence, refreshPresence } = useRealtime();
  const { start: startCall, phase } = useCall();
  const peerId = room?.peer?.id ?? null;
  const isGroup = room?.kind === 'GROUP';
  const muted = Boolean(room?.mutedUntil);
  const suspended = room?.status === 'SUSPENDED';

  const load = useCallback(async () => {
    setError('');
    try {
      const nextRoom = await api.chatRoom(roomId);
      setRoom(nextRoom);
      // A members-only room refuses its message list; show the door instead.
      setMessages(nextRoom.canRead ? await api.chatMessages(roomId) : []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live messages arrive over the socket; the slow poll is only a safety net for
  // when that socket is down, so the server is not asked every eight seconds.
  useEffect(() => {
    const off = on('message.new', (event) => {
      const incoming = event.message as ChatMessageView | undefined;
      if (!incoming || event.roomId !== roomId || incoming.mine) return;
      setMessages((current) =>
        current.some((message) => message.id === incoming.id) ? current : [...current, incoming],
      );
    });
    return off;
  }, [on, roomId]);

  useEffect(() => {
    const timers = new Map<string, number>();
    const clearPeer = (userId: string) => {
      setTypingPeers((current) => {
        if (!(userId in current)) return current;
        const next = { ...current };
        delete next[userId];
        return next;
      });
      const timer = timers.get(userId);
      if (timer) window.clearTimeout(timer);
      timers.delete(userId);
    };

    const offs = [
      on('chat.typing', (event) => {
        if (event.roomId !== roomId || typeof event.userId !== 'string') return;
        const userId = event.userId;
        if (event.typing === false) {
          clearPeer(userId);
          return;
        }
        setTypingPeers((current) => ({
          ...current,
          [userId]: typeof event.name === 'string' ? event.name : '',
        }));
        // A client that crashes mid-word must not leave the bubble up for ever.
        const existing = timers.get(userId);
        if (existing) window.clearTimeout(existing);
        timers.set(
          userId,
          window.setTimeout(() => clearPeer(userId), 6_000),
        );
      }),
      on('chat.read', (event) => {
        if (event.roomId === roomId && typeof event.readAt === 'string') setPeerReadAt(event.readAt);
      }),
      on('chat.delivered', (event) => {
        if (event.roomId !== roomId || typeof event.messageId !== 'string') return;
        setDeliveredIds((current) => ({ ...current, [event.messageId as string]: true }));
      }),
    ];
    return () => {
      offs.forEach((off) => off());
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [on, roomId]);

  // A dropped socket reconnects on its own; the room refetches what it missed.
  useEffect(
    () =>
      on('ready', () => {
        setPeerReadAt(null);
        void load();
      }),
    [on, load],
  );

  // Opening the room, or a message landing while it is open, is what "read" means.
  useEffect(() => {
    if (!room?.isMember) return;
    void api.markRoomRead(roomId).catch(() => undefined);
  }, [room?.isMember, roomId, messages.length]);

  // Mute, removal, promotion and suspension all change what the composer may do.
  useEffect(() => {
    const refresh = (event: RealtimeEvent) => {
      if (event.roomId === roomId) void load();
    };
    const offs = [
      on('group.muted', refresh),
      on('group.unmuted', refresh),
      on('group.removed', refresh),
      on('group.role', refresh),
      on('group.suspended', refresh),
      on('group.reinstated', refresh),
    ];
    return () => offs.forEach((off) => off());
  }, [on, roomId, load]);

  useEffect(() => {
    const timer = setInterval(
      () => {
        if (document.visibilityState === 'visible' && status !== 'online') void load();
      },
      status === 'online' ? 60_000 : 8_000,
    );
    return () => clearInterval(timer);
  }, [load, status]);

  useEffect(() => {
    if (peerId) refreshPresence([peerId]);
  }, [peerId, refreshPresence]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  const isRead = (message: { createdAt: string }) =>
    Boolean(peerReadAt && peerReadAt >= message.createdAt);

  /** A tick only appears once the other side actually had a socket open. */
  const showReceipt = (message: { id: string; createdAt: string }) =>
    Boolean(deliveredIds[message.id]) || isRead(message);

  const receiptLabel = (message: { createdAt: string }) =>
    isRead(message) ? t('messageRead') : t('messageDelivered');

  /** One frame every four seconds while someone types; a pause clears the bubble. */
  function announceTyping(value: string) {
    setDraft(value);
    if (suspended || muted) return;
    const now = Date.now();
    if (value.trim() && now - typingSentAt.current > 4_000) {
      typingSentAt.current = now;
      void api.setTyping(roomId, true).catch(() => undefined);
    }
    if (typingClear.current) window.clearTimeout(typingClear.current);
    typingClear.current = window.setTimeout(() => {
      typingSentAt.current = 0;
      void api.setTyping(roomId, false).catch(() => undefined);
    }, 3_000);
  }

  async function send(media?: { url: string; type: 'IMAGE' | 'VIDEO' }) {
    const body = draft.trim();
    if (!body && !media) return;
    if (!media) setDraft('');
    try {
      const message = await api.sendChatMessage(roomId, body, media);
      setMessages((current) => [...current, message]);
      setRoom((current) =>
        current
          ? {
              ...current,
              isMember: true,
              lastMessage: {
                body: message.body || (message.mediaUrl ? '📷' : ''),
                createdAt: message.createdAt,
                authorName: message.author.displayName,
              },
            }
          : current,
      );
    } catch (err) {
      setError(errorMessage(err));
      if (!media) setDraft(body);
    }
  }

  async function attach(file: File) {
    setBusy(true);
    setError('');
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(file);
      });
      const uploaded = await api.uploadMedia(data);
      await send({ url: uploaded.url, type: uploaded.kind === 'video' ? 'VIDEO' : 'IMAGE' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function remove(messageId: string) {
    try {
      await api.deleteChatMessage(messageId);
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId
            ? { ...message, deleted: true, body: '', mediaUrl: null, mediaType: null }
            : message,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function openPanel(next: Panel) {
    setError('');
    setPanel((current) => (current === next ? null : next));
    if (next === 'members' && !members) {
      await refreshMembers();
      await searchContacts(contactQuery);
    }
    if (next === 'invite' && !invite) {
      try {
        setInvite(await api.roomInvite(roomId));
      } catch (err) {
        setError(errorMessage(err));
      }
    }
  }

  async function searchContacts(value: string) {
    setContactQuery(value);
    try {
      setContacts(await api.chatContacts(value, roomId));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function refreshMembers() {
    try {
      setMembers(await api.roomMembers(roomId));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function moderate(work: () => Promise<ChatRoomMemberView[]>) {
    setBusy(true);
    setError('');
    try {
      setMembers(await work());
      setRoom(await api.chatRoom(roomId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyInvite() {
    if (!invite) return;
    const url = `${window.location.origin}${invite.url}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice(t('groupInviteCopied'));
    } catch {
      setNotice(url);
    }
  }

  async function leaveGroup() {
    if (!window.confirm(t('groupLeave'))) return;
    setBusy(true);
    try {
      await api.leaveChatRoom(roomId);
      navigate('/feed?tab=messages');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function closeCommunity() {
    try {
      await api.deleteRoom(roomId);
      navigate('/feed?tab=messages');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function join() {
    try {
      setRoom(await api.joinChatRoom(roomId));
      setMessages(await api.chatMessages(roomId));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (loading) return <Spinner />;
  if (!room) {
    return (
      <div className="card p-6 text-center text-sm text-ink-500">
        {t('chatRoomUnavailable')}
        <div className="mt-3">
          <Link to="/feed?tab=messages" className="btn-quiet text-xs">
            {t('backToMessages')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col">
      <div className="flex items-center gap-2 border-b border-ink-200 pb-3">
        <Link
          to="/feed?tab=messages"
          className="grid h-9 w-9 place-items-center rounded-full bg-ink-200 text-ink-700"
          aria-label={t('backAria')}
        >
          ←
        </Link>
        {room.avatarUrl ? (
          <img src={room.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
        ) : (
          <Avatar name={room.name} size={38} />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-ink-900">
            {room.name}
            {room.peer?.verified && <VerifiedBadge tier={room.peer.verifiedTier ?? 'SILVER'} size={13} />}
          </p>
          <p className="flex items-center gap-1.5 text-[11px] text-ink-400">
            {room.kind === 'DIRECT' && peerId && (
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${presence[peerId] ? 'bg-emerald-500' : 'bg-ink-400'}`}
              />
            )}
            {room.kind === 'SUPERFAN'
              ? t('superfanRoomNeedsMembership')
              : room.kind === 'DIRECT'
                ? presence[peerId ?? '']
                  ? t('online')
                  : t('directRoomHint')
                : t('chatMembersCount', { count: room.memberCount })}
          </p>
        </div>
        {isGroup && room.isMember && (
          <button
            onClick={() => void openPanel('members')}
            className="btn-quiet px-2 py-1 text-[11px]"
            aria-label={t('groupOpenMembers')}
          >
            <Icon name="users" size={14} />
          </button>
        )}
        {isGroup && room.isMember && (
          <button
            onClick={() => void openPanel('invite')}
            className="btn-quiet px-2 py-1 text-[11px]"
            aria-label={t('groupInviteLink')}
          >
            <Icon name="share" size={14} />
          </button>
        )}
        {isGroup && room.isMember && (
          <button
            onClick={() => setReportRoom(true)}
            className="btn-quiet px-2 py-1 text-[11px] text-coral-400"
          >
            {t('groupReport')}
          </button>
        )}
        {room.kind === 'DIRECT' && peerId && phase === 'idle' && (
          <>
            <button
              onClick={() => void startCall(peerId, 'AUDIO', room.id)}
              className="grid h-9 w-9 place-items-center rounded-full bg-ink-200 text-ink-700"
              aria-label={t('callAudio')}
              title={t('callAudio')}
            >
              📞
            </button>
            <button
              onClick={() => void startCall(peerId, 'VIDEO', room.id)}
              className="grid h-9 w-9 place-items-center rounded-full bg-ink-200 text-ink-700"
              aria-label={t('callVideo')}
              title={t('callVideo')}
            >
              🎥
            </button>
          </>
        )}
        {room.isOwner && !isGroup && (
          <>
            <button onClick={() => void openPanel('members')} className="btn-quiet px-2 py-1 text-[11px]">
              {t('communityMembers')}
            </button>
            <button onClick={() => void closeCommunity()} className="btn-quiet px-2 py-1 text-[11px] text-coral-400">
              {t('communityClose')}
            </button>
          </>
        )}
        {room.kind === 'SUPERFAN' && room.canRead && (
          <Link to="/membership" className="btn-quiet px-2 py-1 text-[11px]">
            {t('membership')}
          </Link>
        )}
      </div>

      {suspended && (
        <p className="mt-2 rounded-xl bg-coral-500/10 px-3 py-2 text-[11px] text-coral-400">
          {t('groupSuspendedBanner')}
          {room.suspendedReason ? ` ${t('groupSuspendedReason', { reason: room.suspendedReason })}` : ''}
        </p>
      )}
      {muted && !suspended && (
        <p className="mt-2 rounded-xl bg-saffron-500/15 px-3 py-2 text-[11px] text-ink-800">
          {t('groupMutedUntil', { when: formatClock(room.mutedUntil!) })}
        </p>
      )}
      {notice && <p className="mt-2 text-center text-[11px] text-emerald-600">{notice}</p>}

      {room.rules && room.canRead && (
        <div className="mt-2 rounded-xl border border-ink-200 px-3 py-2">
          <button
            onClick={() => setShowRules((open) => !open)}
            className="flex w-full items-center justify-between text-[11px] font-semibold text-ink-700"
          >
            {t('groupRules')}
            <span>{showRules ? '▾' : '▸'}</span>
          </button>
          {showRules && <p className="mt-1 whitespace-pre-line text-[12px] text-ink-600">{room.rules}</p>}
        </div>
      )}

      {panel === 'members' && members && (
        <div className="card m-4 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-ink-900">{t('groupMembers')}</p>
            <button onClick={() => setPanel(null)} className="btn-quiet px-2 text-xs">
              {t('close')}
            </button>
          </div>
          <ul className="mt-2 space-y-2">
            {members.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center gap-2 text-[12px] text-ink-700">
                <Avatar name={member.displayName} size={24} />
                <span className="truncate">{member.displayName}</span>
                <span className="rounded-full bg-ink-200 px-2 py-0.5 text-[10px] text-ink-600">
                  {member.role === 'OWNER'
                    ? t('groupRoleOwner')
                    : member.role === 'ADMIN'
                      ? t('groupRoleAdmin')
                      : t('groupRoleMember')}
                </span>
                {member.mutedUntil && (
                  <span className="rounded-full bg-saffron-500/20 px-2 py-0.5 text-[10px] text-ink-700">
                    {t('groupMuted')}
                  </span>
                )}
                {room.isAdmin && member.role !== 'OWNER' && member.id !== user?.id && (
                  <span className="ml-auto flex flex-wrap items-center gap-1.5">
                    {room.isOwner && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void moderate(() =>
                            api.setRoomMemberRole(
                              roomId,
                              member.id,
                              member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN',
                            ),
                          )
                        }
                        className="btn-quiet px-1.5 py-0.5 text-[10px]"
                      >
                        {member.role === 'ADMIN' ? t('groupRemoveAdmin') : t('groupMakeAdmin')}
                      </button>
                    )}
                    {member.mutedUntil ? (
                      <button
                        disabled={busy}
                        onClick={() => void moderate(() => api.unmuteRoomMember(roomId, member.id))}
                        className="btn-quiet px-1.5 py-0.5 text-[10px]"
                      >
                        {t('groupUnmute')}
                      </button>
                    ) : (
                      MUTE_CHOICES.map((choice) => (
                        <button
                          key={choice.minutes}
                          disabled={busy || (member.role === 'ADMIN' && !room.isOwner)}
                          onClick={() =>
                            void moderate(() => api.muteRoomMember(roomId, member.id, choice.minutes))
                          }
                          className="btn-quiet px-1.5 py-0.5 text-[10px]"
                        >
                          {t('groupMute')} · {t(choice.key)}
                        </button>
                      ))
                    )}
                    <button
                      disabled={busy || (member.role === 'ADMIN' && !room.isOwner)}
                      onClick={() => void moderate(() => api.removeRoomMember(roomId, member.id))}
                      className="btn-quiet px-1.5 py-0.5 text-[10px] text-coral-400"
                    >
                      {t('groupRemoveMember')}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {room.isAdmin && (
            <div className="mt-3 border-t border-ink-200 pt-2">
              <p className="text-[11px] font-semibold text-ink-700">{t('groupAddMember')}</p>
              <input
                value={contactQuery}
                onChange={(event) => void searchContacts(event.target.value)}
                placeholder={t('groupSearchPeople')}
                className="field mt-1 !py-1.5 text-[11px]"
                maxLength={60}
              />
              <p className="mt-1 text-[10px] text-ink-400">{t('groupContactsHint')}</p>
              <ul className="mt-1 space-y-1">
                {contacts.map((contact) => (
                  <li key={contact.id} className="flex items-center gap-2 text-[11px] text-ink-700">
                    <Avatar name={contact.displayName} size={20} />
                    <span className="truncate">{contact.displayName}</span>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void moderate(async () => {
                          const next = await api.addRoomMember(roomId, contact.id);
                          setContacts((current) => current.filter((row) => row.id !== contact.id));
                          return next;
                        })
                      }
                      className="btn-quiet ml-auto px-1.5 py-0.5 text-[10px]"
                    >
                      {t('groupAddAction')}
                    </button>
                  </li>
                ))}
              </ul>
              {contacts.length === 0 && (
                <p className="mt-1 text-[10px] text-ink-400">{t('groupNoContacts')}</p>
              )}
            </div>
          )}
        </div>
      )}

      {panel === 'invite' && invite && (
        <div className="card m-4 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-ink-900">{t('groupInviteLink')}</p>
            <button onClick={() => setPanel(null)} className="btn-quiet px-2 text-xs">
              {t('close')}
            </button>
          </div>
          <p className="mt-2 break-all rounded-lg bg-ink-100 px-2 py-1.5 text-[11px] text-ink-700">
            {`${window.location.origin}${invite.url}`}
          </p>
          <p className="mt-1 text-[10px] text-ink-400">{t('groupInviteHint')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button onClick={() => void copyInvite()} className="btn-primary px-3 py-1.5 text-[11px]">
              {t('groupInviteCopy')}
            </button>
            {room.isOwner && (
              <button
                disabled={busy}
                onClick={() =>
                  void (async () => {
                    setBusy(true);
                    try {
                      setInvite(await api.rotateRoomInvite(roomId));
                      setRoom(await api.chatRoom(roomId));
                    } catch (err) {
                      setError(errorMessage(err));
                    } finally {
                      setBusy(false);
                    }
                  })()
                }
                className="btn-quiet px-3 py-1.5 text-[11px]"
              >
                {t('groupInviteRotate')}
              </button>
            )}
            {room.isOwner && (
              <button
                disabled={busy}
                onClick={() =>
                  void (async () => {
                    setBusy(true);
                    try {
                      const next = await api.updateRoom(roomId, { inviteEnabled: !room.inviteEnabled });
                      setRoom(next);
                      setInvite({ ...invite, enabled: next.inviteEnabled });
                    } catch (err) {
                      setError(errorMessage(err));
                    } finally {
                      setBusy(false);
                    }
                  })()
                }
                className="btn-quiet px-3 py-1.5 text-[11px]"
              >
                {room.inviteEnabled ? t('groupInviteOff') : t('groupInviteOn')}
              </button>
            )}
          </div>
        </div>
      )}

      <ReportDialog
        open={reportRoom}
        targetType="GROUP"
        targetId={roomId}
        onClose={() => setReportRoom(false)}
      />

      {!room.canRead ? (
        <div className="card m-4 p-6 text-center">
          {isGroup ? (
            <>
              <p className="text-sm font-semibold text-ink-900">{room.name}</p>
              {room.description && <p className="mt-1 text-xs text-ink-500">{room.description}</p>}
              <p className="mt-2 whitespace-pre-line text-left text-[12px] text-ink-700">
                {room.rules ?? t('groupRulesEmpty')}
              </p>
              <p className="mt-2 text-[11px] text-ink-400">{t('groupRulesAgree')}</p>
              <p className="mt-3 text-[11px] text-ink-500">{t('groupInviteOnly')}</p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-ink-900">{t('superfanLockedTitle')}</p>
              <p className="mt-1 text-xs text-ink-500">{t('superfanLockedHint')}</p>
              <Link to="/membership" className="btn-primary mt-4 inline-block px-4 py-2 text-xs">
                {t('superfanLockedCta')}
              </Link>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="flex-1 space-y-2.5 overflow-y-auto py-4">
            {messages.length === 0 && (
              <p className="py-10 text-center text-sm text-ink-400">{t('chatFirstMessage')}</p>
            )}
            {messages.map((message) => (
              <div
                key={message.id}
                className={`group flex items-end gap-2 ${message.mine ? 'justify-end' : 'justify-start'}`}
              >
                {!message.mine && <Avatar name={message.author.displayName} size={28} />}
                <div className={`max-w-[78%] ${message.mine ? 'text-right' : ''}`}>
                  {!message.mine && (
                    <p className="mb-0.5 flex items-center gap-1 text-[11px] text-ink-500">
                      {message.author.displayName}
                      {message.author.verifiedTier && (
                        <VerifiedBadge tier={message.author.verifiedTier} size={11} />
                      )}
                    </p>
                  )}
                  <div
                    className={`inline-block overflow-hidden rounded-2xl text-left text-[13px] leading-relaxed ${
                      message.deleted
                        ? 'border border-dashed border-ink-300 px-3.5 py-2 italic text-ink-400'
                        : message.mine
                          ? 'bg-saffron-500 text-night-950'
                          : 'bg-ink-200 text-ink-800'
                    }`}
                  >
                    {message.deleted ? (
                      <span className="block px-3.5 py-2">{t('messageDeleted')}</span>
                    ) : (
                      <>
                        {message.mediaUrl && message.mediaType === 'IMAGE' && (
                          <img
                            src={message.mediaUrl}
                            alt=""
                            className="max-h-64 w-full object-cover"
                            loading="lazy"
                          />
                        )}
                        {message.mediaUrl && message.mediaType === 'VIDEO' && (
                          <video src={message.mediaUrl} controls className="max-h-64 w-full" />
                        )}
                        {message.body && <span className="block px-3.5 py-2">{message.body}</span>}
                      </>
                    )}
                  </div>
                  <div
                    className={`mt-0.5 flex items-center gap-1.5 text-[10px] text-ink-400 ${message.mine ? 'justify-end' : ''}`}
                  >
                    <span>{formatClock(message.createdAt)}</span>
                    {message.mine && !message.deleted && showReceipt(message) && (
                      <span className="text-[10px]" title={receiptLabel(message)}>
                        {isRead(message) ? '✓✓' : '✓'}
                      </span>
                    )}
                    {!message.mine && !message.deleted && (
                      <ReportButton
                        targetType="MESSAGE"
                        targetId={message.id}
                        className="opacity-0 transition group-hover:opacity-100"
                      />
                    )}
                    {(message.mine || room.isAdmin) && !message.deleted && (
                      <button
                        onClick={() => void remove(message.id)}
                        className="opacity-0 transition group-hover:opacity-100"
                        aria-label={t('deleteMessageAria')}
                      >
                        <Icon name="trash" size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          {Object.keys(typingPeers).length > 0 && (
            <p className="pb-1 text-[11px] italic text-ink-400">
              {(() => {
                const names = Object.values(typingPeers).filter(Boolean);
                return names.length > 0
                  ? `${names.slice(0, 2).join(', ')} ${t('typingIndicator')}`
                  : t('typingIndicator');
              })()}
            </p>
          )}

          {error && <p className="pb-2 text-center text-xs text-coral-400">{error}</p>}

          {room.isMember ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
              className="sticky bottom-16 flex items-center gap-2 border-t border-ink-200 bg-ink-50/90 py-2.5 backdrop-blur md:bottom-0"
            >
              {!suspended && !muted && (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void attach(file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={busy}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-700"
                    aria-label={t('groupMediaAction')}
                    title={t('groupMediaAction')}
                  >
                    {busy ? '…' : '📷'}
                  </button>
                </>
              )}
              <input
                value={draft}
                onChange={(event) => announceTyping(event.target.value)}
                disabled={suspended || muted}
                placeholder={
                  suspended ? t('groupSuspended') : muted ? t('groupMuted') : t('writeMessagePlaceholder')
                }
                className="field !rounded-full !py-2 text-[13px]"
                maxLength={1000}
              />
              <button
                type="submit"
                disabled={!draft.trim() || suspended || muted}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-coral-500 text-white disabled:opacity-40"
                aria-label={t('sendAction')}
              >
                <Icon name="send" size={16} />
              </button>
            </form>
          ) : isGroup ? (
            <p className="pb-4 text-center text-[11px] text-ink-400">{t('groupInviteOnly')}</p>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void join();
              }}
              className="sticky bottom-16 flex items-center gap-2 border-t border-ink-200 bg-ink-50/90 py-2.5 backdrop-blur md:bottom-0"
            >
              <input
                placeholder={t('joinToReplyPlaceholder')}
                className="field !rounded-full !py-2 text-[13px]"
                readOnly
              />
              <button type="submit" className="btn-primary shrink-0 px-3 py-2 text-xs">
                {t('joinRoom')}
              </button>
            </form>
          )}
        </>
      )}

      {isGroup && room.isMember && !room.isOwner && (
        <button
          onClick={() => void leaveGroup()}
          className="pb-2 text-center text-[11px] text-coral-400"
        >
          {t('groupLeave')}
        </button>
      )}
      {status !== 'online' && (
        <p className="pb-1 text-center text-[10px] text-coral-400">{t('realtimeOffline')}</p>
      )}
      <p className="flex items-center justify-center gap-1 pb-4 pt-1 text-center text-[10px] text-ink-400">
        <Icon name="lock" size={11} />
        {t('chatPrivacyNoteFooter')}
        {user
          ? ` · ${
              user.messagePrivacy === 'EVERYONE'
                ? t('privacyEveryone')
                : user.messagePrivacy === 'FOLLOWERS'
                  ? t('privacyFollowers')
                  : t('privacyNobody')
            }`
          : ''}
      </p>
    </div>
  );
}
