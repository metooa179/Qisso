import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api, errorMessage } from '../src/api';
import { usePrefs } from '../src/prefs';
import { BackBar, Page } from '../src/shell';
import { Button, Chip, ErrorNote } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

/**
 * Password recovery on the phone: the reset link by mail, or an OTP when the
 * reader still has the SIM but not the inbox.
 */
export default function RecoverScreen() {
  const router = useRouter();
  const { t } = usePrefs();
  const [channel, setChannel] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [stage, setStage] = useState<'request' | 'reset'>('request');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function sendLink() {
    setBusy(true);
    setError('');
    try {
      const result = await api.forgotPassword(email.trim());
      setNotice(result.devLink ? `${t('resetLinkSent')} ${result.devLink}` : t('resetLinkSent'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendOtp() {
    setBusy(true);
    setError('');
    try {
      const result = await api.forgotPasswordOtp(phone.trim());
      setDevCode(result.devCode ?? null);
      setStage('reset');
      setNotice(t('otpSentTo', { phone: phone.trim() }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    setError('');
    try {
      await api.resetPasswordOtp({ phone: phone.trim(), code: code.trim(), password });
      router.replace('/login');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const canSubmit =
    channel === 'email'
      ? email.includes('@')
      : stage === 'request'
        ? phone.length === 10
        : code.length === 6 && password.length >= 8;

  return (
    <Page scroll={false}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <BackBar title={t('recoveryTitle')} />
        <Text style={type.caption}>{t('recoveryHint')}</Text>

        <View style={styles.row}>
          <Chip
            label={t('recoveryByEmail')}
            active={channel === 'email'}
            onPress={() => {
              setChannel('email');
              setNotice('');
              setError('');
            }}
          />
          <Chip
            label={t('recoveryByPhone')}
            active={channel === 'phone'}
            onPress={() => {
              setChannel('phone');
              setNotice('');
              setError('');
            }}
          />
        </View>

        {channel === 'email' ? (
          <View style={styles.field}>
            <Text style={type.caption}>{t('email')}</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="you@example.com"
              placeholderTextColor={colors.inkMuted}
              style={styles.input}
            />
          </View>
        ) : (
          <View style={styles.field}>
            <Text style={type.caption}>{t('mobileNumber')}</Text>
            <TextInput
              value={phone}
              onChangeText={(value) => setPhone(value.replace(/\D/g, '').slice(0, 10))}
              keyboardType="number-pad"
              editable={stage === 'request'}
              placeholder="98765 43210"
              placeholderTextColor={colors.inkMuted}
              style={styles.input}
            />
            {stage === 'reset' && (
              <>
                <Text style={type.caption}>{t('otpLabel')}</Text>
                <TextInput
                  value={code}
                  onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
                  keyboardType="number-pad"
                  placeholder="______"
                  placeholderTextColor={colors.inkMuted}
                  style={[styles.input, { letterSpacing: 6, textAlign: 'center' }]}
                />
                <Text style={type.caption}>{t('newPasswordHint')}</Text>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  placeholder={t('passwordMinPlaceholder')}
                  placeholderTextColor={colors.inkMuted}
                  style={styles.input}
                />
                {devCode ? (
                  <Text style={type.caption}>
                    {t('demoCode')}: {devCode}
                  </Text>
                ) : null}
              </>
            )}
          </View>
        )}

        {notice && !error ? <Text style={styles.notice}>{notice}</Text> : null}
        <ErrorNote message={error} />

        <Button
          label={
            channel === 'email'
              ? t('sendResetLink')
              : stage === 'request'
                ? t('sendOtp')
                : t('savePassword')
          }
          variant="accent"
          busy={busy}
          disabled={!canSubmit}
          onPress={() => {
            if (channel === 'email') void sendLink();
            else if (stage === 'request') void sendOtp();
            else void reset();
          }}
        />

        <Pressable onPress={() => router.replace('/login')}>
          <Text style={styles.link}>{t('signIn')}</Text>
        </Pressable>
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { padding: space(4), gap: space(3), paddingBottom: space(10) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  field: { gap: space(1) },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: space(3),
    paddingVertical: space(3),
    backgroundColor: colors.paper,
    color: colors.ink,
  },
  notice: { color: colors.leaf, fontSize: 12 },
  link: { color: colors.accent, textAlign: 'center', fontSize: 13 },
});
