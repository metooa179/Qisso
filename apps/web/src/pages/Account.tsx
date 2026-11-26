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
  const { user, loading, refresh } = useAuth();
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
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('पासवर्ड बदल गया।');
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

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-coral-400">अकाउंट डिलीट/डीएक्टिवेट करें</h2>
        <div className="mt-2 flex items-start gap-2 text-[11px] text-ink-500">
          <Icon name="trash" size={16} className="mt-0.5 shrink-0 text-coral-400" />
          <p>
            एक बार अकाउंट डिलीट हो जाने के बाद, आप इस अकाउंट को पुनः ओपन नहीं कर पाएँगे। बचे हुए कॉइन
            और प्रकाशित रचनाएँ भी हट जाएँगी। सहायता टीम से संपर्क करें।
          </p>
        </div>
      </section>
    </div>
  );
}
