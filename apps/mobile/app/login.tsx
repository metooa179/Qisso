import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { CONTENT_LANGUAGES, DEFAULT_LOCALE } from '@qisso/shared';
import { api, errorMessage, tokenStore } from '../src/api';
import { useAuth } from '../src/auth';
import { Button, Chip, ErrorNote, MeeraFace } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function LoginScreen() {
  const router = useRouter();
  const { signIn, signUp, refresh } = useAuth();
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
          // Mobile UI is Hindi; the picked chip is the rachana language.
          locale: 'hi',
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
      await tokenStore.set(session.token);
      await refresh();
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function social(provider: 'google' | 'facebook') {
    setBusy(true);
    setError('');
    try {
      const session = await api.socialSignIn({ provider });
      await tokenStore.set(session.token);
      await refresh();
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.brand}>
        <View style={styles.logo}>
          <Text style={styles.logoLetter}>Q</Text>
        </View>
        <Text style={styles.heading}>Qisso में आपका स्वागत है</Text>
        <Text style={type.caption}>पढ़ें हज़ारों कहानियाँ बिल्कुल मुफ़्त अपनी मातृभाषा में!</Text>
      </View>

      <View style={{ gap: space(1) }}>
        <Text style={type.caption}>मोबाइल नंबर</Text>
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
              placeholder="6 अंकों का OTP"
              placeholderTextColor={colors.inkMuted}
              style={[styles.input, { textAlign: 'center', letterSpacing: 6 }]}
            />
            {devCode ? <Text style={type.caption}>डेमो कोड: {devCode}</Text> : null}
          </>
        )}
        <Button
          label={otpSent ? 'OTP जाँचें और आगे बढ़ें' : 'OTP भेजें'}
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
        </View>
      </View>

      <View style={styles.divider}>
        <View style={styles.line} />
        <Text style={type.caption}>या ईमेल से</Text>
        <View style={styles.line} />
      </View>

      <View style={styles.tabs}>
        <Chip label="साइन इन" active={mode === 'login'} onPress={() => setMode('login')} />
        <Chip label="साइन अप" active={mode === 'signup'} onPress={() => setMode('signup')} />
      </View>

      <Text style={styles.heading}>
        {mode === 'login' ? 'वापसी पर स्वागत है' : 'Qisso पर अपना खाता बनाएँ'}
      </Text>

      {mode === 'signup' && (
        <View style={{ gap: space(1) }}>
          <Text style={type.caption}>नाम</Text>
          <TextInput
            value={form.displayName}
            onChangeText={(displayName) => setForm({ ...form, displayName })}
            placeholder="आपका नाम"
            placeholderTextColor={colors.inkMuted}
            style={styles.input}
          />
        </View>
      )}

      <View style={{ gap: space(1) }}>
        <Text style={type.caption}>ईमेल</Text>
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
        <Text style={type.caption}>पासवर्ड</Text>
        <TextInput
          value={form.password}
          onChangeText={(password) => setForm({ ...form, password })}
          secureTextEntry
          placeholder="कम से कम 8 अक्षर"
          placeholderTextColor={colors.inkMuted}
          style={styles.input}
        />
      </View>

      {mode === 'signup' && (
        <View style={{ gap: space(2) }}>
          <Text style={type.caption}>रचना की भाषा</Text>
          <View style={styles.langRow}>
            {CONTENT_LANGUAGES.map((language) => (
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
        label={mode === 'login' ? 'साइन इन' : 'खाता बनाएँ'}
        onPress={submit}
        busy={busy}
        disabled={!form.email.includes('@') || form.password.length < 8}
      />

      <Pressable onPress={() => setMode(mode === 'login' ? 'signup' : 'login')}>
        <Text style={styles.switch}>
          {mode === 'login' ? 'नया खाता बनाएँ →' : 'पहले से खाता है? साइन इन करें →'}
        </Text>
      </Pressable>

      <View style={styles.helper}>
        <MeeraFace size={30} />
        <Text style={[type.caption, { flex: 1 }]}>
          मदद चाहिए? मीरा से पूछें — कॉइन, मेंबरशिप, प्राइवेसी, कुछ भी।
        </Text>
      </View>

      <Text style={[type.caption, { textAlign: 'center' }]}>
        आगे बढ़कर, आप हमारी सेवा की शर्तों और गोपनीयता नीति से सहमत होते हैं।
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { padding: space(5), gap: space(4) },
  tabs: { flexDirection: 'row', gap: space(2) },
  heading: { fontSize: 22, fontWeight: '700', color: colors.ink },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space(3),
    paddingVertical: space(2.5),
    fontSize: 15,
    color: colors.ink,
  },
  langRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  brand: { alignItems: 'center', gap: space(2), paddingVertical: space(3) },
  logo: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#14b8d0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLetter: { color: '#04191d', fontSize: 34, fontWeight: '700' },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.sm,
    paddingHorizontal: space(3),
  },
  prefix: { color: colors.inkMuted, fontSize: 15 },
  socialRow: { flexDirection: 'row', gap: space(2), marginTop: space(2) },
  social: {
    flex: 1,
    paddingVertical: space(2.5),
    borderRadius: radius.sm,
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
