import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert } from 'react-native';

import { useActivities } from '../context/ActivityStore';
import { useLanguage } from '../context/LanguageContext';
import { useUser } from '../context/UserStore';
import { track } from '../services/analytics';
import { integrationsApi } from '../services/apiServices';

/**
 * Connecting, syncing and disconnecting Wahoo. The server finishes the connection at
 * /wahooredirect and comes back into the app with ?status=.
 */
export function useWahoo() {
  const { refreshUser } = useUser();
  const { refreshActivities } = useActivities();
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const connect = async () => {
    track('integration_connect_started', { service: 'wahoo' });
    setBusy(true);
    try {
      const { url } = await integrationsApi.getWahooConnectUrl();
      const result = await WebBrowser.openAuthSessionAsync(url, Linking.createURL('wahooredirect'));
      // Also after closing the sheet: the connection may still have finished on the server.
      await refreshUser();
      if (result.type !== 'success' || !result.url) return;
      const status = Linking.parse(result.url).queryParams?.status;
      if (status === 'connected') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert(t('wahoo.connectedTitle'), t('wahoo.connectedBody'));
      } else {
        track('integration_failed', { service: 'wahoo' });
        Alert.alert(t('wahoo.errTitle'), t(status === 'denied' ? 'wahoo.errDenied' : 'wahoo.errConnect'));
      }
    } catch (err: any) {
      track('integration_failed', { service: 'wahoo' });
      Alert.alert(t('wahoo.errTitle'), err?.message || t('wahoo.errConnect'));
    } finally {
      setBusy(false);
    }
  };

  const sync = async () => {
    setSyncing(true);
    try {
      await integrationsApi.syncWahoo();
      await refreshActivities();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err: any) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t('wahoo.errTitle'), err?.message || t('wahoo.errSync'));
      // The athlete may have ended the connection at Wahoo.
      refreshUser().catch(() => {});
    } finally {
      setSyncing(false);
    }
  };

  const disconnect = () =>
    Alert.alert(t('wahoo.disconnectTitle'), t('wahoo.disconnectBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('integrationMsgs.disconnect'),
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await integrationsApi.disconnectWahoo();
            await Promise.all([refreshUser(), refreshActivities()]);
            Alert.alert(t('integrationMsgs.disconnectedTitle'), t('wahoo.disconnected'));
          } catch (err: any) {
            Alert.alert(t('wahoo.errTitle'), err?.message || t('wahoo.errDisconnect'));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  return { connect, sync, disconnect, busy, syncing };
}
