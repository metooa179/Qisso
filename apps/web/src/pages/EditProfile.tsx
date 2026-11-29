import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PROFILE_COUNTRIES, USERNAME_PATTERN, countryLabel } from '@qisso/shared';
import { Icon } from '../components/Icon';
import { Alert, Avatar, EmptyState, Field, Spinner, TextArea } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';

const USERNAME_RE = new RegExp(`^${USERNAME_PATTERN}$`);

/** Everything the PRD asks a profile to carry, in one form. */
export function EditProfile() {
  const { user, loading, refresh } = useAuth();
  const { t, locale } = usePrefs();
  const navigate = useNavigate();
  const avatarInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [country, setCountry] = useState(user?.country ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [coverUrl, setCoverUrl] = useState(user?.coverUrl ?? '');
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>(
    user?.profileVisibility ?? 'PUBLIC',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  if (loading) return <Spinner />;
  if (!user) {
    return (
      <EmptyState
        title={t('profileSignIn')}
        action={
          <Link to="/login" className="btn-primary mt-2">
            {t('signIn')}
          </Link>
        }
      />
    );
  }

  const handle = username.trim().toLowerCase();
  const handleInvalid = handle.length > 0 && !USERNAME_RE.test(handle);

  async function pickImage(
    event: React.ChangeEvent<HTMLInputElement>,
    apply: (url: string) => void,
  ) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('read_failed'));
        reader.readAsDataURL(file);
      });
      const upload = await api.uploadMedia(dataUrl);
      apply(upload.url);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  }

  async function save() {
    if (busy) return;
    if (handleInvalid) {
      setError(t('usernameHint'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.updateProfile({
        displayName: displayName.trim() || undefined,
        username: handle || null,
        bio: bio.trim() || null,
        country: country || null,
        avatarUrl: avatarUrl || null,
        coverUrl: coverUrl || null,
        profileVisibility: visibility,
      });
      await refresh();
      setSaved(true);
      navigate('/profile');
    } catch (err) {
      // A taken handle comes back as its own code, so the message can be exact.
      setError(
        (err as { code?: string }).code === 'username_taken' ? t('usernameTaken') : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <header className="-mx-3 flex items-center gap-2 px-3 pb-1 sm:-mx-5 sm:px-5">
        <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2" aria-label={t('back')}>
          <Icon name="arrowLeft" size={18} />
        </button>
        <h1 className="flex-1 font-display text-lg font-semibold text-ink-900">{t('editProfile')}</h1>
        <button onClick={() => void save()} disabled={busy} className="btn-primary px-4 py-1.5 text-sm">
          {t('save')}
        </button>
      </header>

      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      {saved && !error && (
        <p className="mt-3 rounded-xl border border-saffron-500/40 bg-saffron-500/10 px-3 py-2 text-xs text-saffron-600">
          {t('profileSaved')}
        </p>
      )}

      <section className="card mt-4 overflow-hidden p-0">
        <div className="relative h-32 bg-night-950">
          {coverUrl && (
            <img src={coverUrl} alt="" className="h-full w-full object-cover opacity-90" />
          )}
          <button
            onClick={() => coverInput.current?.click()}
            disabled={busy}
            className="absolute bottom-2 right-2 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
          >
            <Icon name="camera" size={12} />
            {t('changeCover')}
          </button>
          <input
            ref={coverInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => void pickImage(event, setCoverUrl)}
          />
        </div>
        <div className="relative px-4 pb-4">
          <div className="-mt-9 flex items-end gap-3">
            <button
              onClick={() => avatarInput.current?.click()}
              disabled={busy}
              className="relative block rounded-full ring-4 ring-ink-100 disabled:opacity-60"
              aria-label={t('changePhoto')}
            >
              <Avatar name={displayName || user.displayName} src={avatarUrl || null} size={72} />
              <span className="absolute -bottom-0.5 -right-0.5 grid h-6 w-6 place-items-center rounded-full bg-saffron-500 text-night-950">
                <Icon name="camera" size={12} />
              </span>
            </button>
            <p className="pb-1 text-[11px] text-ink-500">{t('changePhoto')}</p>
          </div>
          <input
            ref={avatarInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => void pickImage(event, setAvatarUrl)}
          />
        </div>
      </section>

      <section className="card mt-4 space-y-3 p-4">
        <Field
          label={t('displayName')}
          value={displayName}
          maxLength={60}
          onChange={(event) => setDisplayName(event.target.value)}
        />
        <Field
          label={t('username')}
          value={username}
          placeholder="meera.writes"
          maxLength={24}
          error={handleInvalid ? t('usernameHint') : undefined}
          hint={t('usernameHint')}
          onChange={(event) => setUsername(event.target.value.toLowerCase())}
        />
        <div>
          <TextArea
            label={t('bio')}
            value={bio}
            maxLength={280}
            placeholder={t('bioHint')}
            onChange={(event) => setBio(event.target.value)}
          />
          <p className="mt-1 text-right text-[11px] text-ink-400">{bio.length}/280</p>
        </div>
        <label className="block">
          <span className="label">{t('country')}</span>
          <select
            className="field"
            value={country}
            onChange={(event) => setCountry(event.target.value)}
          >
            <option value="">—</option>
            {PROFILE_COUNTRIES.map((option) => (
              <option key={option.code} value={option.code}>
                {countryLabel(option.code, locale)}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="card mt-4 p-4">
        <h2 className="text-sm font-semibold text-ink-900">{t('profileVisibility')}</h2>
        <div className="mt-3 space-y-2">
          {(
            [
              { id: 'PUBLIC' as const, label: t('visibilityPublic'), hint: t('visibilityPublicHint') },
              { id: 'PRIVATE' as const, label: t('visibilityPrivate'), hint: t('visibilityPrivateHint') },
            ]
          ).map((option) => (
            <button
              key={option.id}
              onClick={() => setVisibility(option.id)}
              className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${
                visibility === option.id
                  ? 'border-saffron-500 bg-saffron-500/10 text-ink-900'
                  : 'border-ink-200 text-ink-600 hover:border-ink-300'
              }`}
            >
              <span>
                {option.label}
                <span className="block text-[11px] text-ink-400">{option.hint}</span>
              </span>
              {visibility === option.id && (
                <Icon name="check" size={15} className="text-saffron-600" />
              )}
            </button>
          ))}
        </div>
      </section>

      <button
        onClick={() => void save()}
        disabled={busy}
        className="btn-primary mt-4 w-full py-2.5 disabled:opacity-60"
      >
        {t('save')}
      </button>
    </div>
  );
}
