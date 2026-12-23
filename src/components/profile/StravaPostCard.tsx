import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { useStravaPost } from '../../hooks/useStravaPost';
import { Card } from '../ui/Card';
import { ConnectWithStravaButton } from '../ui/StravaBrand';

/**
 * Profile -> Connections: posting hand-logged workouts to Strava. The server decides who sees it.
 * Strava's API Policy §2.1 wants the athlete told before connecting what is used, how, and how to
 * stop it, so that text stays visible above the button.
 */
export function StravaPostCard() {
  const theme = useTheme();
  const { t } = useLanguage();
  const { user } = useUser();
  const { connect, disconnect, busy } = useStravaPost();
  const [showManage, setShowManage] = useState(false);
  const connected = !!user?.strava_post_connected;

  if (!connected && !user?.strava_post_available) return null;

  return (
    <Card className="p-4">
      <View className="flex-row justify-between items-center">
        <View className="flex-row items-center gap-3 flex-1 mr-2">
          <View className="w-10 h-10 rounded-xl bg-amber-500/10 items-center justify-center">
            <Ionicons name="share-outline" size={20} color="#EA580C" />
          </View>
          <View className="flex-1">
            <Text className="text-sm font-bold text-theme-text">{t('stravaPost.title')}</Text>
            <Text className="text-xs text-theme-muted mt-0.5">
              {connected ? `${t('connections.connected')} · ${t('stravaPost.status')}` : t('connections.disconnected')}
            </Text>
          </View>
        </View>
        {connected ? (
          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync();
              setShowManage((prev) => !prev);
            }}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg border bg-theme-bg border-theme-border"
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme.textSecondary} />
            ) : (
              <Text className="text-xs font-bold text-theme-text">{showManage ? t('common.done') : t('common.manage')}</Text>
            )}
          </TouchableOpacity>
        ) : null}
      </View>

      {!connected || showManage ? (
        <View className="mt-3 pt-3 border-t border-theme-border/50 gap-y-3">
          <Text className="text-xs text-theme-muted leading-4">{t('stravaPost.what')}</Text>
          <Text className="text-xs font-semibold text-theme-text leading-4">
            {t('stravaPost.how', { activity: t('quickActions.activity') })}
          </Text>
          <Text className="text-xs text-theme-muted leading-4">{t('stravaPost.coach')}</Text>
          <Text className="text-xs text-theme-muted leading-4">{t('stravaPost.keeps')}</Text>
          {connected ? (
            <TouchableOpacity
              onPress={disconnect}
              disabled={busy}
              className="py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 flex-row items-center justify-center"
            >
              <Ionicons name="unlink-outline" size={14} color="#EF4444" />
              <Text className="text-xs font-bold text-rose-500 ml-1.5">{t('connections.disconnect')}</Text>
            </TouchableOpacity>
          ) : (
            <ConnectWithStravaButton onPress={connect} loading={busy} />
          )}
        </View>
      ) : null}
    </Card>
  );
}
