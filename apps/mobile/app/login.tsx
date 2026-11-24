import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LANGUAGES } from '@katha/shared';
import { errorMessage } from '../src/api';
import { useAuth } from '../src/auth';
import { Button, Chip, ErrorNote } from '../src/ui';
import { colors, radius, space, type } from '../src/theme';

export default function LoginScreen() {
  const router = useRouter();
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [form, setForm] = useState({
    email: '',
    password: '',
    displayName: '',
    locale: 'hi',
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
          locale: form.locale,
        });
      router.back();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.tabs}>
        <Chip label="साइन इन" active={mode === 'login'} onPress={() => setMode('login')} />
        <Chip label="साइन अप" active={mode === 'signup'} onPress={() => setMode('signup')} />
      </View>

      <Text style={styles.heading}>
        {mode === 'login' ? 'वापसी पर स्वागत है' : 'कथा पर अपना खाता बनाएँ'}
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
          <Text style={type.caption}>पसंदीदा भाषा</Text>
          <View style={styles.langRow}>
            {LANGUAGES.slice(0, 6).map((language) => (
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
  switch: { color: colors.saffron, fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
