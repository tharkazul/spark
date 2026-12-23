import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert } from 'react-native';

import { useLanguage } from '../context/LanguageContext';
import { useUser } from '../context/UserStore';
import { track } from '../services/analytics';
import { stravaPostApi } from '../services/apiServices';

/** The server's error codes (services/stravaPost.js) that have their own explanation. */
const ERROR_TEXT: Record<string, string> = {
  STRAVA_NO_WRITE: 'stravaPost.errNoWrite',
  STRAVA_RECONNECT: 'stravaPost.errReconnect',
  STRAVA_DUPLICATE: 'stravaPost.errDuplicate',
  STRAVA_BUSY: 'stravaPost.errBusy',
  STRAVA_UNSURE: 'stravaPost.errUnsure',
};

/**
 * Post to Strava: connecting, disconnecting and posting one workout the athlete logged by hand.
 * rooka only asks to post and never reads from Strava, so this is not useStravaConnect, which
 * belongs to the old import.
 */
export function useStravaPost() {
  const { refreshUser } = useUser();
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);

  const showError = (err: any) =>
    Alert.alert(t('stravaPost.errTitle'), t(ERROR_TEXT[err?.data?.code] || 'stravaPost.errFailed'));

  const connect = async () => {
    track('integration_connect_started', { service: 'strava' });
    setBusy(true);
    try {
      const { url } = await stravaPostApi.connectUrl();
      const result = await WebBrowser.openAuthSessionAsync(url, Linking.createURL('oauthredirect'));
      if (result.type !== 'success') return;
      const { code, state } = Linking.parse(result.url).queryParams ?? {};
      if (typeof code !== 'string' || typeof state !== 'string') return; // cancelled on Strava's page
      await stravaPostApi.connect(code, state);
      await refreshUser();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(t('stravaPost.connectedTitle'), t('stravaPost.connectedBody', { activity: t('quickActions.activity') }));
    } catch (err: any) {
      track('integration_failed', { service: 'strava' });
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = () =>
    Alert.alert(t('stravaPost.disconnectTitle'), t('stravaPost.disconnectBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('integrationMsgs.disconnect'),
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await stravaPostApi.disconnect();
            await refreshUser();
            Alert.alert(t('integrationMsgs.disconnectedTitle'), t('stravaPost.disconnected'));
          } catch (err) {
            showError(err);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  /** Shows exactly what goes to Strava, and posts it when the athlete agrees. */
  const post = (activityId: string | number, summary: string, onPosted: (url: string) => void) =>
    Alert.alert(t('stravaPost.confirmTitle'), `${summary}\n\n${t('stravaPost.confirmBody')}`, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('stravaPost.confirm'),
        onPress: async () => {
          setBusy(true);
          try {
            const { url } = await stravaPostApi.post(activityId);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            onPosted(url);
          } catch (err: any) {
            if (err?.data?.code === 'STRAVA_RECONNECT') refreshUser().catch(() => {});
            showError(err);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  return { connect, disconnect, post, busy };
}
