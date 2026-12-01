import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { Card } from '../ui/Card';
import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { useTheme } from '@/hooks/use-theme';
import { useActivitySources } from '../../hooks/useActivitySources';
import { useStravaConnect } from '../../hooks/useStravaConnect';

const DISMISS_KEY = '@rooka:strava_card_dismissed';
const STRAVA_ORANGE = '#FC4C02';

interface HomeStravaCardProps {
  /** Synced workouts so far: the card waits for the first one. */
  activityCount: number;
}

/**
 * For athletes whose workouts come in through Garmin or Apple Health: Strava is the one
 * connection that also shows rooka to others, as rooka adds the planned workout and the rooka
 * score to each Strava activity. The "connect your watch" banner disappears once any source
 * is connected, so these athletes were never told (1 Dec 2026). Shown after the first synced
 * workout, until Strava is connected or the athlete closes it (for good).
 */
export function HomeStravaCard({ activityCount }: HomeStravaCardProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const { user } = useUser();
  const { hasActivitySource } = useActivitySources();
  const { handleConnectStrava, stravaLoading } = useStravaConnect();
  const [dismissed, setDismissed] = useState(true); // hidden until storage says otherwise

  useEffect(() => {
    AsyncStorage.getItem(DISMISS_KEY)
      .then((v) => setDismissed(v === '1'))
      .catch(() => setDismissed(false));
  }, []);

  const hasStrava = Boolean(user?.strava_connected || (user as any)?.strava_athlete_id);
  if (dismissed || hasStrava || !hasActivitySource || activityCount < 1) return null;

  const dismiss = () => {
    Haptics.selectionAsync();
    setDismissed(true);
    AsyncStorage.setItem(DISMISS_KEY, '1').catch(() => {});
  };

  return (
    <Card>
      <View className="flex-row items-start gap-3">
        <View className="w-9 h-9 rounded-xl items-center justify-center" style={{ backgroundColor: `${STRAVA_ORANGE}26` }}>
          <Ionicons name="share-social-outline" size={18} color={STRAVA_ORANGE} />
        </View>
        <View className="flex-1">
          <Text className="text-sm font-extrabold text-theme-text">{t('home.stravaCardTitle')}</Text>
          <Text className="text-xs text-theme-muted mt-1 leading-relaxed">{t('home.stravaCardBody')}</Text>
        </View>
        <Pressable
          hitSlop={8}
          onPress={dismiss}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
          className="w-6 h-6 items-center justify-center rounded-full bg-theme-bg border border-theme-border"
        >
          <Ionicons name="close" size={13} color={theme.textSecondary} />
        </Pressable>
      </View>
      <Pressable
        disabled={stravaLoading}
        onPress={() => {
          Haptics.selectionAsync();
          handleConnectStrava();
        }}
        // Same shape as the recovery card's "Ask your coach to adjust today" button.
        className="mt-3 py-2.5 rounded-button flex-row items-center justify-center gap-1.5"
        style={{ backgroundColor: STRAVA_ORANGE }}
      >
        {stravaLoading ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <>
            <Ionicons name="link-outline" size={16} color="#FFFFFF" />
            <Text className="text-sm font-bold text-white">{t('onboarding.connectStrava')}</Text>
          </>
        )}
      </Pressable>
    </Card>
  );
}
