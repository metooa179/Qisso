import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ChatMessageView, ChatRoomMemberView, ChatRoomView } from '@qisso/shared';
import { Icon } from '../components/Icon';
import { Avatar, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCall } from '../lib/call';
import { useRealtime } from '../lib/realtime';
import { formatClock } from '../lib/time';
import { usePrefs } from '../lib/prefs';

export function Chat() {
  const { t } = usePrefs();
  const { roomId = '' } = useParams();
  const { user } = useAuth();
  const [room, setRoom] = useState<ChatRoomView | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [members, setMembers] = useState<ChatRoomMemberView[] | null>(null);
  const navigate = useNavigate();
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const { on, status, presence, refreshPresence } = useRealtime();
  const { start: startCall, phase } = useCall();
  const peerId = room?.peer?.id ?? null;

  const load = useCallback(async () => {
    setError('');
    try {
      const nextRoom = await api.chatRoom(roomId);
      setRoom(nextRoom);
      // A members-only room refuses its message list; show the door instead.
      if (nextRoom.canRead) setMessages(await api.chatMessages(roomId));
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

  async function send() {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    try {
      const message = await api.sendChatMessage(roomId, body);
      setMessages((current) => [...current, message]);
      setRoom((current) =>
        current ? { ...current, isMember: true, lastMessage: { body, createdAt: message.createdAt, authorName: message.author.displayName } } : current,
      );
    } catch (err) {
      setError(errorMessage(err));
      setDraft(body);
    }
  }

  async function remove(messageId: string) {
    try {
      await api.deleteChatMessage(messageId);
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId ? { ...message, deleted: true, body: '' } : message,
        ),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function showMembers() {
    try {
      setMembers(await api.roomMembers(roomId));
    } catch (err) {
      setError(errorMessage(err));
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
      <div className="flex items-center gap-3 border-b border-ink-200 pb-3">
        <Link to="/feed?tab=messages" className="grid h-9 w-9 place-items-center rounded-full bg-ink-200 text-ink-700" aria-label={t('backAria')}>
          ←
        </Link>
        <Avatar name={room.name} size={38} />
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
        {room.isOwner && (
          <>
            <button onClick={() => void showMembers()} className="btn-quiet px-2 py-1 text-[11px]">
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

      {members && (
        <div className="card m-4 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-ink-900">{t('communityMembers')}</p>
            <button onClick={() => setMembers(null)} className="btn-quiet px-2 text-xs">
              {t('close')}
            </button>
          </div>
          <ul className="mt-2 space-y-1.5">
            {members.map((member) => (
              <li key={member.id} className="flex items-center gap-2 text-[12px] text-ink-700">
                <Avatar name={member.displayName} size={24} />
                <span className="truncate">{member.displayName}</span>
                {member.role === 'OWNER' && (
                  <span className="ml-auto rounded-full bg-gold-500/20 px-2 py-0.5 text-[10px] text-gold-400">
                    {t('communityOwner')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!room.canRead ? (
        <div className="card m-4 p-6 text-center">
          <p className="text-sm font-semibold text-ink-900">{t('superfanLockedTitle')}</p>
          <p className="mt-1 text-xs text-ink-500">{t('superfanLockedHint')}</p>
          <Link to="/membership" className="btn-primary mt-4 inline-block px-4 py-2 text-xs">
            {t('superfanLockedCta')}
          </Link>
        </div>
      ) : (
        <>
        <div className="flex-1 space-y-2.5 overflow-y-auto py-4">
          {messages.length === 0 && (
            <p className="py-10 text-center text-sm text-ink-400">{t('chatFirstMessage')}</p>
          )}
          {messages.map((message) => (
            <div key={message.id} className={`group flex items-end gap-2 ${message.mine ? 'justify-end' : 'justify-start'}`}>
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
                  className={`inline-block rounded-2xl px-3.5 py-2 text-left text-[13px] leading-relaxed ${
                    message.deleted
                      ? 'border border-dashed border-ink-300 italic text-ink-400'
                      : message.mine
                        ? 'bg-saffron-500 text-night-950'
                        : 'bg-ink-200 text-ink-800'
                  }`}
                >
                  {message.deleted ? t('messageDeleted') : message.body}
                </div>
                <div className={`mt-0.5 flex items-center gap-1.5 text-[10px] text-ink-400 ${message.mine ? 'justify-end' : ''}`}>
                  <span>{formatClock(message.createdAt)}</span>
                  {(message.mine || room.isOwner) && !message.deleted && (
                    <button onClick={() => void remove(message.id)} className="opacity-0 transition group-hover:opacity-100" aria-label={t('deleteMessageAria')}>
                      <Icon name="trash" size={11} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {error && <p className="pb-2 text-center text-xs text-coral-400">{error}</p>}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
          className="sticky bottom-16 flex items-center gap-2 border-t border-ink-200 bg-ink-50/90 py-2.5 backdrop-blur md:bottom-0"
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={room.isMember ? t('writeMessagePlaceholder') : t('joinToReplyPlaceholder')}
            className="field !rounded-full !py-2 text-[13px]"
            maxLength={1000}
          />
          {room.isMember ? (
            <button
              type="submit"
              disabled={!draft.trim()}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-coral-500 text-white disabled:opacity-40"
              aria-label={t('sendAction')}
            >
              <Icon name="send" size={16} />
            </button>
          ) : (
            <button type="button" onClick={() => void join()} className="btn-primary shrink-0 px-3 py-2 text-xs">
              {t('joinRoom')}
            </button>
          )}
        </form>
        </>
      )}

      {status !== 'online' && (
        <p className="pb-1 text-center text-[10px] text-coral-400">{t('realtimeOffline')}</p>
      )}
      <p className="flex items-center justify-center gap-1 pb-4 pt-1 text-center text-[10px] text-ink-400">
        <Icon name="lock" size={11} />
        {t('chatPrivacyNoteFooter')}
        {user ? ` · ${
            user.messagePrivacy === 'EVERYONE'
              ? t('privacyEveryone')
              : user.messagePrivacy === 'FOLLOWERS'
                ? t('privacyFollowers')
                : t('privacyNobody')
          }` : ''}
      </p>
    </div>
  );
}
