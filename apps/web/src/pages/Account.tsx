import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CONTENT_LANGUAGES, DEFAULT_LOCALE, SYSTEM_LANGUAGES } from '@qisso/shared';
import { Icon } from '../components/Icon';
import { Alert, Avatar, EmptyState } from '../components/UI';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';

type Gender = 'FEMALE' | 'MALE' | 'OTHER';

const GENDERS: Array<{ id: Gender; label: string }> = [
  { id: 'FEMALE', label: 'स्त्री' },
  { id: 'MALE', label: 'पुरुष' },
  { id: 'OTHER', label: 'Other' },
];

export function Account() {
  const { user, loading, refresh, replaceToken, signOut } = useAuth();
  const navigate = useNavigate();

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [locale, setLocale] = useState<string>(DEFAULT_LOCALE);
  const [contentLocale, setContentLocale] = useState<string>(DEFAULT_LOCALE);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifyLink, setVerifyLink] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpUri, setTotpUri] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpPassword, setTotpPassword] = useState('');

  useEffect(() => {
    if (!user) return;
    const [first, ...rest] = user.displayName.split(' ');
    setFirstName(first ?? '');
    setLastName(rest.join(' '));
    setPhone(user.phone ?? '');
    setBirthDate(user.birthDate ?? '');
    setGender((user.gender as Gender | null) ?? '');
    setLocale(user.locale);
    setContentLocale(user.contentLocale);
  }, [user]);

  if (loading) return null;
  if (!user) {
    return (
      <EmptyState
        title="अकाउंट के लिए साइन इन करें"
        action={
          <Link to="/login" className="btn-primary mt-2">
            साइन इन
          </Link>
        }
      />
    );
  }

  const currentUser = user;

  async function save() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const displayName = [firstName.trim(), lastName.trim()].filter(Boolean).join(' ');
      await api.updateProfile({
        displayName: displayName.length >= 2 ? displayName : currentUser.displayName,
        locale,
        contentLocale,
        phone: phone.trim() === '' ? null : phone.trim(),
        birthDate: birthDate === '' ? null : birthDate,
        gender: gender === '' ? null : gender,
      });
      await refresh();
      setNotice('अकाउंट सहेजा गया।');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function changePassword() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.changePassword(currentPassword, newPassword);
      // Other devices were signed out; this one carries on with the new token.
      replaceToken(result.token);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('पासवर्ड बदल गया। बाकी डिवाइस साइन आउट हो गए।');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function startTotp() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const setup = await api.twoFactorSetup();
      setTotpSecret(setup.secret);
      setTotpUri(setup.otpauthUrl);
      setTotpCode('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function enableTotp() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.twoFactorEnable(totpCode);
      await refresh();
      setTotpSecret('');
      setTotpUri('');
      setTotpCode('');
      setNotice('2FA चालू हो गया। अगली बार साइन इन में कोड माँगा जाएगा।');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function disableTotp() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.twoFactorDisable({ password: totpPassword, code: totpCode });
      await refresh();
      setTotpPassword('');
      setTotpCode('');
      setNotice('2FA बंद कर दिया। बाकी डिवाइस साइन आउट हो गए।');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendVerification() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.requestEmailVerification();
      if (result.devLink) {
        setVerifyLink(result.devLink);
        setNotice('मेल सर्वर सेट नहीं है — नीचे दिए लिंक से सत्यापित करें।');
      } else {
        setNotice('सत्यापन लिंक आपके ईमेल पर भेज दिया गया।');
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOutEverywhere() {
    setBusy(true);
    setError('');
    try {
      await api.logoutEverywhere();
      signOut();
      navigate('/login');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function downloadData() {
    setBusy(true);
    setError('');
    try {
      const data = await api.exportMyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `qisso-data-${user?.id ?? 'export'}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setNotice('डेटा डाउनलोड हो गया।');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    setBusy(true);
    setError('');
    try {
      await api.deleteAccount({ password: deletePassword, confirm: 'DELETE' });
      signOut();
      navigate('/login');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="btn-quiet -ml-2 px-2" aria-label="वापस">
          <Icon name="arrowLeft" size={18} />
        </button>
        <h1 className="font-display text-lg font-semibold text-ink-900">अकाउंट</h1>
        <button onClick={() => void save()} disabled={busy} className="ml-auto btn-primary px-3 py-1.5 text-xs">
          <Icon name="check" size={14} /> सहेजें
        </button>
      </div>

      <div className="flex items-center gap-3">
        <Avatar name={user.displayName} size={56} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink-900">{user.displayName}</p>
          <p className="truncate text-xs text-ink-500">{user.email}</p>
        </div>
      </div>

      {notice && <Alert tone="info">{notice}</Alert>}
      {error && <Alert>{error}</Alert>}

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">पहला नाम</h2>
        <input className="field mt-2" value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="पहला नाम" />
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">अंतिम नाम</h2>
        <input className="field mt-2" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="अंतिम नाम" />
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">सिस्टम भाषा</h2>
        <p className="text-[11px] text-ink-500">मेन्यू, बटन और संदेश इस भाषा में दिखेंगे।</p>
        <select className="field mt-2" value={locale} onChange={(e) => setLocale(e.target.value)}>
          {SYSTEM_LANGUAGES.map((language) => (
            <option key={language.code} value={language.code}>
              {language.label}
            </option>
          ))}
        </select>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">रचना की भाषा</h2>
        <p className="text-[11px] text-ink-500">आप किस भाषा में लिखेंगे और पढ़ना चाहेंगे।</p>
        <select
          className="field mt-2"
          value={contentLocale}
          onChange={(e) => setContentLocale(e.target.value)}
        >
          {CONTENT_LANGUAGES.map((language) => (
            <option key={language.code} value={language.code}>
              {language.label}
            </option>
          ))}
        </select>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">Phone Number</h2>
        <input
          className="field mt-2"
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/[^0-9]/g, '').slice(0, 10))}
          placeholder="10 अंकों का मोबाइल नंबर"
          inputMode="numeric"
        />
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">जन्मतिथि</h2>
        <div className="mt-2 flex items-center gap-2">
          <input
            type="date"
            className="field"
            value={birthDate}
            onChange={(e) => setBirthDate(e.target.value)}
          />
          <span className="text-saffron-600">
            <Icon name="calendar" size={18} />
          </span>
        </div>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-ink-900">लिंग</h2>
        <div className="mt-3 flex flex-wrap gap-5">
          {GENDERS.map((option) => (
            <button
              key={option.id}
              onClick={() => setGender(option.id)}
              className="flex items-center gap-2 text-sm text-ink-700"
            >
              <span
                className={`grid h-5 w-5 place-items-center rounded-full border-2 ${
                  gender === option.id ? 'border-saffron-500' : 'border-ink-400'
                }`}
              >
                {gender === option.id && <span className="h-2.5 w-2.5 rounded-full bg-saffron-500" />}
              </span>
              {option.label}
            </button>
          ))}
        </div>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-semibold text-ink-900">Email</h2>
        <input className="field" value={user.email} readOnly disabled />
        <p className="text-[11px] text-ink-500">
          ईमेल बदलने के लिए सहायता टीम से संपर्क करें — पहचान सत्यापन ज़रूरी है।
        </p>

        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-ink-200 px-3 py-2.5">
          <span className={user.emailVerified ? 'text-emerald-600' : 'text-coral-400'}>
            <Icon name={user.emailVerified ? 'check' : 'alert'} size={16} />
          </span>
          <p className="text-xs text-ink-700">
            {user.emailVerified ? 'ईमेल सत्यापित है।' : 'ईमेल अभी सत्यापित नहीं है।'}
          </p>
          {!user.emailVerified && (
            <button
              onClick={() => void sendVerification()}
              disabled={busy}
              className="btn-quiet ml-auto px-2 py-1 text-xs"
            >
              सत्यापन लिंक भेजें
            </button>
          )}
        </div>
        {verifyLink && (
          <a href={verifyLink} className="block break-all text-[11px] text-saffron-600 underline">
            {verifyLink}
          </a>
        )}

        <button
          onClick={() => void signOutEverywhere()}
          disabled={busy}
          className="btn-quiet w-full py-2 text-xs"
        >
          सभी डिवाइस से साइन आउट करें
        </button>

        <div className="border-t border-ink-200 pt-3">
          <h3 className="text-sm font-semibold text-ink-900">पासवर्ड बदलें</h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <input
              type="password"
              className="field"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="मौजूदा पासवर्ड"
            />
            <input
              type="password"
              className="field"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="नया पासवर्ड (8+ अक्षर)"
            />
          </div>
          <button
            onClick={() => void changePassword()}
            disabled={busy || currentPassword.length < 8 || newPassword.length < 8}
            className="btn-accent mt-2 w-full py-2.5 text-sm"
          >
            पासवर्ड बदलें
          </button>
        </div>
      </section>

      <section className="card space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink-900">दो-चरणीय सुरक्षा (2FA)</h2>
            <p className="text-[11px] text-ink-500">
              ऑथेंटिकेटर ऐप से साइन इन में एक अतिरिक्त कोड माँगा जाएगा।
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold ${
              user.twoFactorEnabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-ink-200 text-ink-600'
            }`}
          >
            {user.twoFactorEnabled ? 'चालू' : 'बंद'}
          </span>
        </div>

        {!user.twoFactorEnabled && !totpSecret && (
          <button onClick={() => void startTotp()} disabled={busy} className="btn-quiet w-full py-2 text-xs">
            <Icon name="shield" size={14} /> 2FA सेट करें
          </button>
        )}

        {!user.twoFactorEnabled && totpSecret && (
          <div className="space-y-2 rounded-xl bg-ink-100 px-3 py-2">
            <p className="text-[11px] text-ink-600">
              ऐप में यह कुंजी जोड़ें, फिर 6 अंकों का कोड डालें।
            </p>
            <p className="break-all font-mono text-xs text-ink-900">{totpSecret}</p>
            <p className="break-all text-[10px] text-ink-500">{totpUri}</p>
            <div className="flex gap-2">
              <input
                className="field flex-1"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                placeholder="6 अंकों का कोड"
              />
              <button
                onClick={() => void enableTotp()}
                disabled={busy || totpCode.length !== 6}
                className="btn-accent px-3 py-2 text-xs"
              >
                चालू करें
              </button>
            </div>
          </div>
        )}

        {user.twoFactorEnabled && (
          <div className="space-y-2">
            <input
              type="password"
              className="field"
              value={totpPassword}
              onChange={(e) => setTotpPassword(e.target.value)}
              placeholder="पासवर्ड"
            />
            <input
              className="field"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              placeholder="ऑथेंटिकेटर का कोड"
            />
            <button
              onClick={() => void disableTotp()}
              disabled={busy || totpPassword.length < 8 || totpCode.length !== 6}
              className="btn-quiet w-full py-2 text-xs text-coral-400"
            >
              2FA बंद करें
            </button>
          </div>
        )}
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-semibold text-ink-900">आपका डेटा (DPDP)</h2>
        <p className="text-[11px] text-ink-500">
          आपके अकाउंट, रचनाओं, टिप्पणियों और कमाई की पूरी कॉपी JSON फ़ाइल में डाउनलोड करें।
        </p>
        <button
          onClick={() => void downloadData()}
          disabled={busy}
          className="btn-quiet w-full py-2 text-xs"
        >
          <Icon name="download" size={14} /> मेरा डेटा डाउनलोड करें
        </button>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-semibold text-coral-400">अकाउंट डिलीट करें</h2>
        <div className="flex items-start gap-2 text-[11px] text-ink-500">
          <Icon name="trash" size={16} className="mt-0.5 shrink-0 text-coral-400" />
          <p>
            डिलीट करने पर ईमेल, फ़ोन और बैंक विवरण तुरंत हट जाते हैं और साइन इन बंद हो जाता है।
            भुगतान और टैक्स रिकॉर्ड कानूनी कारणों से सुरक्षित रहते हैं।
          </p>
        </div>
        <input
          type="password"
          className="field"
          value={deletePassword}
          onChange={(e) => setDeletePassword(e.target.value)}
          placeholder="पासवर्ड"
        />
        <input
          className="field"
          value={deleteConfirm}
          onChange={(e) => setDeleteConfirm(e.target.value.toUpperCase())}
          placeholder="पुष्टि के लिए DELETE लिखें"
        />
        <button
          onClick={() => void deleteAccount()}
          disabled={busy || deletePassword.length < 8 || deleteConfirm !== 'DELETE'}
          className="w-full rounded-xl border border-coral-500/50 py-2 text-xs font-semibold text-coral-400 disabled:opacity-40"
        >
          अकाउंट हमेशा के लिए डिलीट करें
        </button>
      </section>
    </div>
  );
}
