import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ChatMessageView, ChatRoomView } from '@katha/shared';
import { Icon } from '../components/Icon';
import { Avatar, Spinner } from '../components/UI';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatClock } from '../lib/time';

export function Chat() {
  const { roomId = '' } = useParams();
  const { user } = useAuth();
  const [room, setRoom] = useState<ChatRoomView | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [nextRoom, nextMessages] = await Promise.all([
        api.chatRoom(roomId),
        api.chatMessages(roomId),
      ]);
      setRoom(nextRoom);
      setMessages(nextMessages);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while the tab is visible so replies show up without a refresh.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 8000);
    return () => clearInterval(timer);
  }, [load]);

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
        {error || 'चैटरूम नहीं मिला'}
        <div className="mt-3">
          <Link to="/feed?tab=messages" className="btn-quiet text-xs">
            मैसेज पर लौटें
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col">
      <div className="flex items-center gap-3 border-b border-ink-200 pb-3">
        <Link to="/feed?tab=messages" className="grid h-9 w-9 place-items-center rounded-full bg-ink-200 text-ink-700" aria-label="वापस">
          ←
        </Link>
        <Avatar name={room.name} size={38} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-ink-900">
            {room.name}
            {room.peer?.verified && <VerifiedBadge tier={room.peer.verifiedTier ?? 'SILVER'} size={13} />}
          </p>
          <p className="text-[11px] text-ink-400">
            {room.kind === 'SUPERFAN'
              ? 'सुपरफैन चैटरूम · मेंबरशिप ज़रूरी'
              : room.kind === 'DIRECT'
                ? 'निजी बातचीत · सिर्फ़ आप दोनों'
                : `${room.memberCount} सदस्य`}
          </p>
        </div>
        {room.kind === 'SUPERFAN' && (
          <Link to="/membership" className="btn-quiet px-2 py-1 text-[11px]">
            मेंबरशिप
          </Link>
        )}
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto py-4">
        {messages.length === 0 && (
          <p className="py-10 text-center text-sm text-ink-400">पहला संदेश आपका हो सकता है।</p>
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
                {message.deleted ? 'यह संदेश हटा दिया गया' : message.body}
              </div>
              <div className={`mt-0.5 flex items-center gap-1.5 text-[10px] text-ink-400 ${message.mine ? 'justify-end' : ''}`}>
                <span>{formatClock(message.createdAt)}</span>
                {message.mine && !message.deleted && (
                  <button onClick={() => void remove(message.id)} className="opacity-0 transition group-hover:opacity-100" aria-label="संदेश हटाएँ">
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
          placeholder={room.isMember ? 'संदेश लिखें…' : 'जवाब देने के लिए जुड़ें…'}
          className="field !rounded-full !py-2 text-[13px]"
          maxLength={1000}
        />
        {room.isMember ? (
          <button
            type="submit"
            disabled={!draft.trim()}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-coral-500 text-white disabled:opacity-40"
            aria-label="भेजें"
          >
            <Icon name="send" size={16} />
          </button>
        ) : (
          <button type="button" onClick={() => void join()} className="btn-primary shrink-0 px-3 py-2 text-xs">
            जुड़ें
          </button>
        )}
      </form>

      <p className="flex items-center justify-center gap-1 pb-4 pt-1 text-center text-[10px] text-ink-400">
        <Icon name="lock" size={11} />
        संदेश निजी हैं। हटाया गया संदेश दोनों तरफ़ से हट जाता है और कभी फ़ॉरवर्ड नहीं होता।
        {user ? ` · ${user.messagePrivacy === 'EVERYONE' ? 'सभी संदेश भेज सकते हैं' : user.messagePrivacy === 'FOLLOWERS' ? 'सिर्फ़ फ़ॉलोअर संदेश भेज सकते हैं' : 'संदेश बंद हैं'}` : ''}
      </p>
    </div>
  );
}
