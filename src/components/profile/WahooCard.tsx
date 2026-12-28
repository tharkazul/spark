import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { useWahoo } from '../../hooks/useWahoo';
import { Card } from '../ui/Card';

/**
 * Profile -> Connections: Wahoo. Finished workouts come in, planned bike sessions go out. The
 * server decides who sees it (WAHOO_USERS). What rooka does with the data stands above the
 * button, because it differs from the other services: private, no map, deleted on disconnect.
 */
export function WahooCard() {
  const theme = useTheme();
  const { t } = useLanguage();
  const { user } = useUser();
  const { connect, sync, disconnect, busy, syncing } = useWahoo();
  const [showManage, setShowManage] = useState(false);
  const connected = !!user?.wahoo_connected;

  if (!connected && !user?.wahoo_available) return null;

  return (
    <Card className="p-4">
      <View className="flex-row justify-between items-center">
        <View className="flex-row items-center gap-3 flex-1 mr-2">
          <View className="w-10 h-10 rounded-xl bg-sky-500/10 items-center justify-center">
            <Ionicons name="speedometer-outline" size={20} color="#0284C7" />
          </View>
          <View className="flex-1">
            <Text className="text-sm font-bold text-theme-text">Wahoo</Text>
            <Text className="text-xs text-theme-muted mt-0.5">
              {connected ? `${t('connections.connected')} · ${t('wahoo.status')}` : t('connections.disconnected')}
            </Text>
          </View>
        </View>

        <View className="flex-row items-center gap-2">
          {connected ? (
            <TouchableOpacity
              onPress={sync}
              disabled={syncing || busy}
              accessibilityRole="button"
              accessibilityLabel={t('wahoo.sync')}
              className="p-2 rounded-lg bg-theme-bg border border-theme-border items-center justify-center"
            >
              {syncing ? (
                <ActivityIndicator size="small" color={theme.tint} />
              ) : (
                <Ionicons name="sync-outline" size={15} color={theme.tint} />
              )}
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync();
              if (connected) setShowManage((prev) => !prev);
              else connect();
            }}
            disabled={busy}
            className={`px-3 py-1.5 rounded-lg border ${
              connected ? 'bg-theme-bg border-theme-border' : 'bg-theme-accent/10 border-theme-accent/30'
            }`}
          >
            {busy ? (
              <ActivityIndicator size="small" color={connected ? theme.textSecondary : theme.tint} />
            ) : (
              <Text className={`text-xs font-bold ${connected ? 'text-theme-text' : 'text-theme-accent'}`}>
                {connected ? (showManage ? t('common.done') : t('common.manage')) : t('common.connect')}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {!connected || showManage ? (
        <View className="mt-3 pt-3 border-t border-theme-border/50 gap-y-3">
          <Text className="text-xs text-theme-muted leading-4">{t('wahoo.what')}</Text>
          <Text className="text-xs text-theme-muted leading-4">{t('wahoo.privacy')}</Text>
          <Text className="text-xs text-theme-muted leading-4">{t('wahoo.stop')}</Text>
          {connected ? (
            <TouchableOpacity
              onPress={disconnect}
              disabled={busy}
              className="py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 flex-row items-center justify-center"
            >
              <Ionicons name="unlink-outline" size={14} color="#EF4444" />
              <Text className="text-xs font-bold text-rose-500 ml-1.5">{t('wahoo.disconnectTitle')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}
