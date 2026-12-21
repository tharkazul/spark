import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from 'react-native';

import { BottomSheetModal } from '../ui/BottomSheetModal';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { userApi } from '../../services/apiServices';

/**
 * Deleting the account is confirmed with the password, or with a code emailed to the account's
 * address (Apple and Google sign-ins have no password they know). The server checks it (ROO-46).
 */
export function DeleteAccountSheet({
  visible,
  onClose,
  onDeleted,
}: {
  visible: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useLanguage();
  const theme = useTheme();
  const [mode, setMode] = useState<'password' | 'code'>('password');
  const [value, setValue] = useState('');
  const [sending, setSending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeSent, setCodeSent] = useState(false);

  // Start from the password field every time the sheet is opened again.
  const close = () => {
    setMode('password');
    setValue('');
    setError(null);
    setCodeSent(false);
    onClose();
  };

  const sendCode = async () => {
    setSending(true);
    setError(null);
    try {
      await userApi.requestDeleteCode();
      setMode('code');
      setValue('');
      setCodeSent(true);
    } catch (e: any) {
      setError(e?.message || t('accountMsgs.deleteFailed'));
    } finally {
      setSending(false);
    }
  };

  const confirmDelete = async () => {
    if (!value.trim() || deleting) return;
    setDeleting(true);
    setError(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    try {
      await userApi.deleteAccount(mode === 'password' ? { password: value } : { code: value.trim() });
      onDeleted();
    } catch (e: any) {
      setError(e?.message || t('accountMsgs.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  };

  const ready = mode === 'password' ? value.length > 0 : /^\d{6}$/.test(value.trim());

  return (
    <BottomSheetModal visible={visible} onClose={close} showHandle>
      <View className="pb-8 gap-y-3">
        <Text className="text-lg font-extrabold text-theme-text">{t('account.deleteAccountConfirmTitle')}</Text>
        <Text className="text-sm text-theme-muted">{t('account.deleteAccountConfirmBody')}</Text>

        <Text className="text-xs font-bold text-theme-text mt-1">
          {mode === 'password' ? t('account.deleteConfirmPassword') : t('account.deleteConfirmCode')}
        </Text>
        {codeSent && mode === 'code' ? <Text className="text-xs text-theme-muted">{t('account.deleteCodeSent')}</Text> : null}
        <TextInput
          value={value}
          onChangeText={(text) => {
            setValue(text);
            if (error) setError(null);
          }}
          onSubmitEditing={confirmDelete}
          secureTextEntry={mode === 'password'}
          keyboardType={mode === 'code' ? 'number-pad' : 'default'}
          textContentType={mode === 'password' ? 'password' : 'oneTimeCode'}
          autoComplete={mode === 'password' ? 'current-password' : 'one-time-code'}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={mode === 'code' ? 6 : 200}
          placeholder={mode === 'password' ? t('account.deletePasswordPlaceholder') : '123456'}
          placeholderTextColor={theme.textSecondary}
          className="bg-theme-inset rounded-inset px-3 py-3 text-base text-theme-text"
        />
        {error ? <Text className="text-xs font-semibold text-semantic-error">{error}</Text> : null}

        {mode === 'password' ? (
          <TouchableOpacity onPress={sendCode} disabled={sending} activeOpacity={0.7} className="py-1.5 self-start flex-row items-center gap-x-1.5">
            {sending ? <ActivityIndicator size="small" color={theme.tint} /> : <Ionicons name="mail-outline" size={14} color={theme.tint} />}
            <Text className="text-sm font-semibold text-theme-accent">{t('account.deleteUseCode')}</Text>
          </TouchableOpacity>
        ) : (
          <View className="flex-row gap-x-4">
            <TouchableOpacity onPress={sendCode} disabled={sending} activeOpacity={0.7} className="py-1.5">
              <Text className="text-sm font-semibold text-theme-accent">{t('account.deleteResendCode')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setMode('password');
                setValue('');
                setError(null);
              }}
              activeOpacity={0.7}
              className="py-1.5"
            >
              <Text className="text-sm font-semibold text-theme-accent">{t('account.deleteUsePassword')}</Text>
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity
          onPress={confirmDelete}
          disabled={!ready || deleting}
          activeOpacity={0.8}
          accessibilityRole="button"
          className={`mt-2 py-3.5 rounded-2xl items-center justify-center ${ready ? 'bg-semantic-error' : 'bg-theme-border'}`}
        >
          {deleting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text className="text-white font-bold text-base">{t('account.permanentlyDelete')}</Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity onPress={close} activeOpacity={0.7} className="py-2 items-center">
          <Text className="text-sm font-semibold text-theme-muted">{t('common.cancel')}</Text>
        </TouchableOpacity>
      </View>
    </BottomSheetModal>
  );
}
