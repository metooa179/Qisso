import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ChatInviteView } from '@qisso/shared';
import { Avatar, Spinner } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';

/** The screen an invite link opens: what the group is, its rules, then the door. */
export function GroupJoin() {
  const { t } = usePrefs();
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<ChatInviteView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setInvite(await api.chatInvite(code));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    void load();
  }, [load]);

  async function join() {
    setBusy(true);
    try {
      const room = await api.joinChatInvite(code);
      navigate(`/chat/${room.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Spinner />;
  if (!invite) {
    return (
      <div className="card mx-auto max-w-md p-6 text-center">
        <p className="text-sm font-semibold text-ink-900">{t('groupJoinInvalid')}</p>
        {error && <p className="mt-1 text-[11px] text-coral-400">{error}</p>}
        <Link to="/feed?tab=messages" className="btn-quiet mt-3 inline-block px-3 py-1.5 text-xs">
          {t('backToMessages')}
        </Link>
      </div>
    );
  }

  const suspended = invite.status === 'SUSPENDED';

  return (
    <div className="card mx-auto max-w-md p-6">
      <div className="flex items-center gap-3">
        <Avatar name={invite.name} size={52} src={invite.avatarUrl} />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-ink-900">{invite.name}</p>
          <p className="text-[11px] text-ink-500">
            {t('chatMembersCount', { count: invite.memberCount })}
            {' · '}
            {t('groupRoleOwner')}: {invite.ownerName}
          </p>
        </div>
      </div>

      {invite.description && (
        <p className="mt-3 text-[12px] leading-relaxed text-ink-600">{invite.description}</p>
      )}

      <div className="mt-3 rounded-xl bg-ink-200/60 px-3 py-2">
        <p className="text-[11px] font-semibold text-ink-700">{t('groupRules')}</p>
        <p className="mt-1 whitespace-pre-wrap text-[12px] text-ink-600">
          {invite.rules ?? t('groupRulesEmpty')}
        </p>
        <p className="mt-2 text-[10px] text-ink-400">{t('groupRulesAgree')}</p>
      </div>

      {suspended && <p className="mt-3 text-[11px] text-coral-400">{t('groupSuspended')}</p>}
      {error && <p className="mt-2 text-[11px] text-coral-400">{error}</p>}

      {invite.joined ? (
        <Link to={`/chat/${invite.roomId}`} className="btn-primary mt-4 block w-full py-2 text-center text-xs">
          {t('groupOpenMembers')}
        </Link>
      ) : (
        <button
          onClick={() => void join()}
          disabled={busy || suspended}
          className="btn-primary mt-4 w-full py-2 text-xs disabled:opacity-40"
        >
          {t('groupJoin')}
        </button>
      )}
    </div>
  );
}
