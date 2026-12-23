import React, { useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/hooks/use-theme';
import { ScalePressable } from '../ui/ScalePressable';
import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { userApi } from '../../services/apiServices';

/**
 * Under the email field in Profile, while nobody has confirmed the address: sends a 6-digit code
 * to it and checks the code. A typo here means a password reset never arrives.
 */
export function ConfirmEmail() {
  const theme = useTheme();
  const { t } = useLanguage();
  const { user, refreshUser } = useUser();
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err: any) {
      setError(err?.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const sendCode = () =>
    attempt(async () => {
      const res = await userApi.sendEmailCode();
      if (res.verified) await refreshUser();
      else setCodeSent(true);
    });

  const confirm = () =>
    attempt(async () => {
      await userApi.confirmEmail(code);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await refreshUser();
    });

  return (
    <View className="mt-2 p-3 rounded-xl bg-theme-bg border border-theme-border/30 gap-y-2">
      <View className="flex-row items-start gap-2">
        <Ionicons name="mail-unread-outline" size={16} color={theme.textSecondary} />
        <Text className="flex-1 text-xs text-theme-muted leading-4">
          {codeSent ? t('confirmEmail.sent', { email: user?.email ?? '' }) : t('confirmEmail.why')}
        </Text>
      </View>

      {codeSent ? (
        <View className="flex-row items-center gap-2">
          <TextInput
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, ''))}
            placeholder={t('confirmEmail.code')}
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel={t('confirmEmail.code')}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={6}
            className="flex-1 bg-theme-card rounded-xl p-3 border border-theme-border/30 text-theme-text font-bold text-base"
          />
          <ScalePressable
            onPress={confirm}
            disabled={busy || code.length !== 6}
            activeScale={0.96}
            haptic="selection"
            className={`px-4 py-3 rounded-xl bg-theme-accent-strong justify-center items-center ${code.length === 6 ? '' : 'opacity-50'}`}
          >
            {busy ? (
              <ActivityIndicator size="small" color="#FFF" />
            ) : (
              <Text className="text-white font-bold text-xs">{t('confirmEmail.confirm')}</Text>
            )}
          </ScalePressable>
        </View>
      ) : null}

      {error ? <Text className="text-xs font-semibold text-rose-500">{error}</Text> : null}

      <ScalePressable onPress={sendCode} disabled={busy} activeScale={0.96} haptic="selection" className="self-start py-1">
        <Text className="text-xs font-bold text-theme-accent">
          {codeSent ? t('auth.resendCode') : t('confirmEmail.send')}
        </Text>
      </ScalePressable>
    </View>
  );
}
