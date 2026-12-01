import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import React, { useState } from 'react';
import { track } from '../../services/analytics';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Image } from 'expo-image';

import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { useUser } from '../../context/UserStore';
import { integrationsApi } from '../../services/apiServices';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { useStravaConnect } from '../../hooks/useStravaConnect';

interface IntegrationsSheetProps {
  visible: boolean;
  onClose: () => void;
}

export const IntegrationsSheet: React.FC<IntegrationsSheetProps> = ({ visible, onClose }) => {
  const theme = useTheme();
  const { user, refreshUser } = useUser();
  const { t } = useLanguage();

  const isGarminActive = !!user?.garmin_connected;
  const isStravaActive = !!(user?.strava_connected || (user as any)?.strava_athlete_id);

  const [garminLoading, setGarminLoading] = useState(false);
  const { handleConnectStrava, stravaLoading, setStravaLoading } = useStravaConnect();

  // Garmin's official connection: the server makes the PKCE pair and swaps the code at
  // /garminredirect, which deep-links back with ?status= (same flow as Profile -> Connections).
  const handleConnectGarmin = async () => {
    track('integration_connect_started', { service: 'garmin' });
    setGarminLoading(true);
    try {
      const { url: authUrl } = await integrationsApi.getGarminConnectUrl();
      const result = await WebBrowser.openAuthSessionAsync(authUrl, Linking.createURL('garminredirect'));
      await refreshUser();
      if (result.type === 'success' && result.url) {
        const status = Linking.parse(result.url).queryParams?.status;
        if (status === 'connected') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          Alert.alert(t('integrationMsgs.garminConnectedTitle'), t('integrationMsgs.garminConnectedOfficial'));
        } else {
          Alert.alert(
            t('integrationMsgs.garminErrorTitle'),
            status === 'denied' ? t('integrationMsgs.garminDenied') : t('integrationMsgs.garminOauthFailed')
          );
        }
      }
    } catch (err: any) {
      track('integration_failed', { service: 'garmin' });
      Alert.alert(t('integrationMsgs.garminErrorTitle'), err?.message || t('integrationMsgs.garminOauthFailed'));
    } finally {
      setGarminLoading(false);
    }
  };

  // Garmin disconnect handler
  const handleDisconnectGarmin = async () => {
    Alert.alert(
      t('onboarding.garminDisconnectBtn'),
      t('integrationMsgs.disconnectGarminBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('integrationMsgs.disconnect'),
          style: 'destructive',
          onPress: async () => {
            setGarminLoading(true);
            try {
              await integrationsApi.disconnectGarmin();
              await refreshUser();
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert(t('integrationMsgs.disconnectedTitle'), t('integrationMsgs.garminDisconnected'));
            } catch (err: any) {
              Alert.alert(t('common.error'), err?.message || t('integrationMsgs.garminDisconnectFailed'));
            } finally {
              setGarminLoading(false);
            }
          },
        },
      ]
    );
  };

  // Strava disconnect handler
  const handleDisconnectStrava = async () => {
    Alert.alert(
      t('onboarding.stravaDisconnectBtn'),
      t('integrationMsgs.disconnectStravaBodyUnlink'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('integrationMsgs.disconnect'),
          style: 'destructive',
          onPress: async () => {
            setStravaLoading(true);
            try {
              await integrationsApi.disconnectStrava();
              await refreshUser();
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert(t('integrationMsgs.disconnectedTitle'), t('integrationMsgs.stravaDisconnected'));
            } catch (err: any) {
              Alert.alert(t('common.error'), err?.message || t('integrationMsgs.stravaDisconnectFailed'));
            } finally {
              setStravaLoading(false);
            }
          },
        },
      ]
    );
  };

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      showHandle
      header={
        <View className="mb-1">
          {/* Header */}
          <View className="flex-row items-center justify-between mb-2">
            <View className="flex-row items-center gap-2">
              <View className="w-8 h-8 rounded-full bg-theme-accent/15 items-center justify-center">
                <Ionicons name="hardware-chip-outline" size={18} color={theme.tint} />
              </View>
              <Text className="text-lg font-extrabold text-theme-text">
                {t('onboarding.integrationsTitle')}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              className="w-8 h-8 rounded-full bg-theme-bg items-center justify-center border border-theme-border"
            >
              <Ionicons name="close" size={16} color={theme.textSecondary} />
            </Pressable>
          </View>

          <Text className="text-xs text-theme-muted mb-3 leading-relaxed">
            {t('onboarding.syncSmartwatchSubtitle')}
          </Text>
        </View>
      }
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={{ flexShrink: 1 }}
      >
        {/* GARMIN CARD: Garmin's official connection. Garmin's brand rules ask for the
            full "Garmin Connect" name with its app tile. */}
          <View className="bg-theme-bg border border-theme-border rounded-2xl p-4 mb-4">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-3 flex-1 mr-2">
                <Image
                  source={require('../../../assets/images/garmin-connect-tile.png')}
                  style={{ width: 40, height: 40, borderRadius: 10 }}
                  contentFit="contain"
                  accessibilityLabel="Garmin Connect"
                />
                <View className="flex-1">
                  <View className="flex-row items-center gap-1.5 flex-wrap">
                    <Text className="text-sm font-bold text-theme-text">{t('connections.garminConnect')}</Text>
                    {isGarminActive && (
                      <View className="bg-semantic-success/15 px-2 py-0.5 rounded-full flex-row items-center gap-1">
                        <Ionicons name="checkmark-circle" size={11} color="#22C55E" />
                        <Text className="text-semantic-success text-[10px] font-bold">
                          {t('onboarding.garminConnectedBadge')}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text className="text-xs text-theme-muted">{t('onboarding.garminSubtitle')}</Text>
                </View>
              </View>

              {isGarminActive ? (
                <Pressable
                  disabled={garminLoading}
                  onPress={handleDisconnectGarmin}
                  className="px-3 py-1.5 bg-semantic-error/10 border border-semantic-error/30 rounded-lg"
                >
                  <Text className="text-semantic-error font-bold text-xs">
                    {garminLoading ? '...' : t('onboarding.garminDisconnectBtn')}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  disabled={garminLoading}
                  onPress={handleConnectGarmin}
                  className="px-4 py-2 bg-theme-accent-strong rounded-xl flex-row items-center gap-1.5 shadow-sm"
                >
                  {garminLoading ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="link-outline" size={14} color="#FFFFFF" />
                      <Text className="text-white font-bold text-xs">{t('common.connect', 'Connect')}</Text>
                    </>
                  )}
                </Pressable>
              )}
            </View>
          </View>

          {/* STRAVA CARD */}
          <View className="bg-theme-bg border border-theme-border rounded-2xl p-4">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-3 flex-1 mr-2">
                <View className="w-10 h-10 rounded-xl bg-[#FC4C02]/15 items-center justify-center">
                  <Ionicons name="bicycle" size={20} color="#FC4C02" />
                </View>
                <View className="flex-1">
                  <View className="flex-row items-center gap-1.5 flex-wrap">
                    <Text className="text-sm font-bold text-theme-text">
                      {t('onboarding.stravaTitle')}
                    </Text>
                    {isStravaActive && (
                      <View className="bg-semantic-success/15 px-2 py-0.5 rounded-full flex-row items-center gap-1">
                        <Ionicons name="checkmark-circle" size={11} color="#22C55E" />
                        <Text className="text-semantic-success text-[10px] font-bold">
                          {t('onboarding.stravaConnectedBadge')}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text className="text-xs text-theme-muted">
                    {t('onboarding.stravaSubtitle')}
                  </Text>
                </View>
              </View>

              {isStravaActive ? (
                <Pressable
                  disabled={stravaLoading}
                  onPress={handleDisconnectStrava}
                  className="px-3 py-1.5 bg-semantic-error/10 border border-semantic-error/30 rounded-lg"
                >
                  <Text className="text-semantic-error font-bold text-xs">
                    {stravaLoading ? '...' : t('onboarding.stravaDisconnectBtn')}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  disabled={stravaLoading}
                  onPress={handleConnectStrava}
                  className="px-4 py-2 bg-[#FC4C02] rounded-xl flex-row items-center gap-1.5 shadow-sm"
                >
                  {stravaLoading ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="link-outline" size={14} color="#FFFFFF" />
                      <Text className="text-white font-bold text-xs">
                        {t('onboarding.connectStrava')}
                      </Text>
                    </>
                  )}
                </Pressable>
              )}
            </View>
          </View>

        </ScrollView>
    </BottomSheetModal>
  );
};
