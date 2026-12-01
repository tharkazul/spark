import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert } from 'react-native';

import { API_BASE_URL } from '../constants/api';
import { useLanguage } from '../context/LanguageContext';
import { useUser } from '../context/UserStore';
import { track } from '../services/analytics';
import { integrationsApi } from '../services/apiServices';

/**
 * Strava's OAuth connect: opens Strava, swaps the code on the server and refreshes the user.
 * Shared by the integrations sheet and the "Show your analysis on Strava" card.
 * The connected state shows up on the user (strava_connected) once it succeeds.
 */
export function useStravaConnect() {
  const { refreshUser } = useUser();
  const { t } = useLanguage();
  const [stravaLoading, setStravaLoading] = useState(false);

  const handleConnectStrava = async () => {
    track('integration_connect_started', { service: 'strava' });
    setStravaLoading(true);
    try {
      const clientId = '208765';
      const stravaRedirectUri = `${API_BASE_URL}/oauthredirect`;
      const appDeepLink = Linking.createURL('oauthredirect');
      const authUrl = `https://www.strava.com/oauth/mobile/authorize?client_id=${clientId}&response_type=code&redirect_uri=${encodeURIComponent(
        stravaRedirectUri
      )}&scope=activity:read_all,activity:write&approval_prompt=force`;

      const result = await WebBrowser.openAuthSessionAsync(authUrl, appDeepLink);
      if (result.type === 'success' && result.url) {
        let code: string | undefined;
        try {
          code = new URL(result.url).searchParams.get('code') || undefined;
        } catch (_) {
          const match = result.url.match(/[?&]code=([^&]+)/);
          if (match) code = match[1];
        }
        if (code) {
          const finishConnect = async (allowShared: boolean) => {
            const res = await integrationsApi.exchangeStravaCode(code!, allowShared);
            await refreshUser();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            Alert.alert(
              t('onboarding.stravaTitle'),
              res?.message || t('onboarding.stravaSuccessMsg')
            );
          };

          try {
            await finishConnect(false);
          } catch (exchangeErr: any) {
            if (exchangeErr?.data?.code === 'STRAVA_ALREADY_LINKED') {
              Alert.alert(
                t('integrationMsgs.alreadyLinkedTitle'),
                t('integrationMsgs.alreadyLinkedBody', { name: exchangeErr.data.linkedUsername }),
                [
                  { text: t('common.cancel'), style: 'cancel' },
                  {
                    text: t('integrationMsgs.connectAnyway'),
                    onPress: () => {
                      finishConnect(true).catch((retryErr: any) =>
                        Alert.alert(t('integrationMsgs.stravaErrorTitle'), retryErr?.message || t('integrationMsgs.stravaConnectFailed'))
                      );
                    },
                  },
                ]
              );
            } else {
              Alert.alert(t('integrationMsgs.stravaErrorTitle'), exchangeErr?.message || t('integrationMsgs.stravaConnectFailed'));
            }
          }
        }
      }
    } catch (err: any) {
      track('integration_failed', { service: 'strava' });
      Alert.alert(t('integrationMsgs.stravaErrorTitle'), err?.message || t('integrationMsgs.stravaOpenFailed'));
    } finally {
      setStravaLoading(false);
    }
  };

  return { handleConnectStrava, stravaLoading, setStravaLoading };
}
