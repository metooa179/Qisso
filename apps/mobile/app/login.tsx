import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DEFAULT_LOCALE, SYSTEM_LANGUAGES, type Locale } from '@qisso/shared';
import { useContentLanguages } from '../src/languages';
import { api, errorMessage, tokenStore } from '../src/api';
import { useAuth } from '../src/auth';
import { usePrefs } from '../src/prefs';
import { Button, Chip, ErrorNote, MeeraFace } from '../src/ui';
import { Page } from '../src/shell';
import { colors, radius, serif, shadow, space, type } from '../src/theme';

export default function LoginScreen() {
  const router = useRouter();
  const { signIn, signUp, refresh } = useAuth();
  const { t, locale, setLocale } = usePrefs();
  const contentLanguages = useContentLanguages();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [form, setForm] = useState<{
    email: string;
    password: string;
    displayName: string;
    locale: string;
  }>({
    email: '',
    password: '',
    displayName: '',
    locale: DEFAULT_LOCALE,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (mode === 'login') await signIn(form.email.trim(), form.password);
      else
        await signUp({
          email: form.email.trim(),
          password: form.password,
          displayName: form.displayName.trim(),
          locale,
          contentLocale: form.locale,
        });
      router.back();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function requestCode() {
    setBusy(true);
    setError('');
    try {
      const challenge = await api.requestPhoneCode(phone.trim());
      setDevCode(challenge.devCode);
      setOtpSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    setBusy(true);
    setError('');
    try {
      const session = await api.verifyPhoneCode({ phone: phone.trim(), code: otp.trim() });
      await tokenStore.setSession(session);
      await refresh();
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function social(provider: 'google' | 'facebook' | 'apple') {
    setBusy(true);
    setError('');
    try {
      const session = await api.socialSignIn({ provider });
      await tokenStore.setSession(session);
      await refresh();
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page header={false} scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.card}>
      <View style={styles.brand}>
        <View style={styles.logo}>
          <Text style={styles.logoLetter}>Q</Text>
        </View>
        <Text style={styles.heading}>{t('welcome')}</Text>
        <Text style={type.caption}>{t('welcomeSub')}</Text>
        <View style={styles.langRow}>
          {SYSTEM_LANGUAGES.map((language) => (
            <Chip
              key={language.code}
              label={language.label}
              active={locale === language.code}
              onPress={() => setLocale(language.code as Locale)}
            />
          ))}
        </View>
      </View>

      <View style={{ gap: space(1) }}>
        <Text style={type.caption}>{t('phoneNumber')}</Text>
        <View style={styles.phoneRow}>
          <Text style={styles.prefix}>+91</Text>
          <TextInput
            value={phone}
            onChangeText={(value) => setPhone(value.replace(/\D/g, '').slice(0, 10))}
            keyboardType="number-pad"
            placeholder="98765 43210"
            placeholderTextColor={colors.inkMuted}
            style={[styles.input, { flex: 1, borderWidth: 0 }]}
          />
        </View>
        {otpSent && (
          <>
            <TextInput
              value={otp}
              onChangeText={(value) => setOtp(value.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              placeholder={t('otpPlaceholder')}
              placeholderTextColor={colors.inkMuted}
              style={[styles.input, { textAlign: 'center', letterSpacing: 6 }]}
            />
            {devCode ? <Text style={type.caption}>
                {t('demoCode')}: {devCode}
              </Text> : null}
          </>
        )}
        <Button
          label={otpSent ? t('otpVerify') : t('otpSend')}
          variant="accent"
          onPress={() => (otpSent ? void verifyCode() : void requestCode())}
          busy={busy}
          disabled={phone.length !== 10 || (otpSent && otp.length !== 6)}
        />
        <View style={styles.socialRow}>
          <Pressable onPress={() => void social('google')} style={styles.social}>
            <Text style={styles.socialText}>G · Google</Text>
          </Pressable>
          <Pressable onPress={() => void social('facebook')} style={styles.social}>
            <Text style={styles.socialText}>f · Facebook</Text>
          </Pressable>
          {/* App Store rule: an app offering Google sign-in must offer Apple too. */}
          {Platform.OS === 'ios' && (
            <Pressable onPress={() => void social('apple')} style={styles.social}>
              <Text style={styles.socialText}> · Apple</Text>
            </Pressable>
          )}
        </View>
      </View>

      <View style={styles.divider}>
        <View style={styles.line} />
        <Text style={type.caption}>{t('orEmail')}</Text>
        <View style={styles.line} />
      </View>

      <View style={styles.tabs}>
        <Chip label={t('signIn')} active={mode === 'login'} onPress={() => setMode('login')} />
        <Chip label={t('signUp')} active={mode === 'signup'} onPress={() => setMode('signup')} />
      </View>

      <Text style={styles.heading}>
        {mode === 'login' ? t('welcomeBack') : t('createAccountSub')}
      </Text>

      {mode === 'signup' && (
        <View style={{ gap: space(1) }}>
          <Text style={type.caption}>{t('nameLabel')}</Text>
          <TextInput
            value={form.displayName}
            onChangeText={(displayName) => setForm({ ...form, displayName })}
            placeholder={t('displayName')}
            placeholderTextColor={colors.inkMuted}
            style={styles.input}
          />
        </View>
      )}

      <View style={{ gap: space(1) }}>
        <Text style={type.caption}>{t('email')}</Text>
        <TextInput
          value={form.email}
          onChangeText={(email) => setForm({ ...form, email })}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder="you@example.com"
          placeholderTextColor={colors.inkMuted}
          style={styles.input}
        />
      </View>

      <View style={{ gap: space(1) }}>
        <Text style={type.caption}>{t('password')}</Text>
        <TextInput
          value={form.password}
          onChangeText={(password) => setForm({ ...form, password })}
          secureTextEntry
          placeholder={t('passwordMinPlaceholder')}
          placeholderTextColor={colors.inkMuted}
          style={styles.input}
        />
      </View>

      {mode === 'signup' && (
        <View style={{ gap: space(2) }}>
          <Text style={type.caption}>{t('contentLanguage')}</Text>
          <View style={styles.langRow}>
            {contentLanguages.map((language) => (
              <Chip
                key={language.code}
                label={language.label}
                active={form.locale === language.code}
                onPress={() => setForm({ ...form, locale: language.code })}
              />
            ))}
          </View>
        </View>
      )}

      <ErrorNote message={error} />

      <Button
        label={mode === 'login' ? t('signIn') : t('createAccount')}
        onPress={submit}
        busy={busy}
        disabled={!form.email.includes('@') || form.password.length < 8}
      />

      <Pressable onPress={() => setMode(mode === 'login' ? 'signup' : 'login')}>
        <Text style={styles.switch}>
          {mode === 'login' ? t('switchToSignup') : t('switchToSignin')}
        </Text>
      </Pressable>

      {mode === 'login' && (
        <Pressable onPress={() => router.push('/recover')}>
          <Text style={styles.switch}>{t('forgotPassword')}</Text>
        </Pressable>
      )}

      <View style={styles.helper}>
        <MeeraFace size={30} />
        <Text style={[type.caption, { flex: 1 }]}>
          {t('signInHelp')}
        </Text>
      </View>

      <Text style={[type.caption, { textAlign: 'center' }]}>
        {t('signInTerms')}
      </Text>
          </View>
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: space(4) },
  card: {
    width: '100%',
    maxWidth: 440,
    gap: space(4),
    padding: space(5),
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    ...shadow.card,
  },
  tabs: { flexDirection: 'row', gap: space(2) },
  heading: { fontFamily: serif, fontSize: 20, fontWeight: '700', color: colors.text },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space(3),
    paddingVertical: space(2.5),
    fontSize: 15,
    color: colors.ink,
  },
  langRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  brand: { alignItems: 'center', gap: space(2), paddingBottom: space(2) },
  logo: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLetter: { fontFamily: serif, color: colors.accentInk, fontSize: 32, fontWeight: '700' },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space(3),
  },
  prefix: { color: colors.inkMuted, fontSize: 15 },
  socialRow: { flexDirection: 'row', gap: space(2), marginTop: space(2) },
  social: {
    flex: 1,
    paddingVertical: space(2.5),
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
  },
  socialText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  line: { flex: 1, height: 1, backgroundColor: colors.line },
  helper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    backgroundColor: colors.card,
    borderRadius: radius.sm,
    padding: space(3),
  },
  switch: { color: colors.saffron, fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
