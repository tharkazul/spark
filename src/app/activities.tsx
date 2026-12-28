import React from 'react';
import { useTrackScreen } from '../services/analytics';
import { View, Text, FlatList } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card } from '../components/ui/Card';
import { SportMedallion } from '../components/ui/SportMedallion';
import { GarminAttribution } from '../components/ui/GarminAttribution';
import { PoweredByStrava } from '../components/ui/StravaBrand';
import { StatValue } from '../components/ui/StatValue';
import { useTabBarInset } from '../hooks/useTabBarInset';
import { useActivities } from '../context/ActivityStore';
import { useLanguage } from '../context/LanguageContext';
import { formatPaceOrSpeed, getPaceParts } from '../utils/paceFormat';
import { formatRelativeDay, formatDistance, formatDuration } from '../utils/format';
import { sourceAttribution } from '../utils/sourceAttribution';

export default function ActivitiesScreen() {
  useTrackScreen('activities');
  const { activities, loading, refreshActivities } = useActivities();
  const { t, language } = useLanguage();
  const tabBarInset = useTabBarInset();

  const formattedActivities = activities.map((act) => ({
    id: String(act.id),
    title: act.name,
    attribution: sourceAttribution(act),
    type: act.sport_type,
    distanceKm: act.distance_km,
    durationMin: act.moving_time_min,
    paceParts: getPaceParts(act.distance_km, act.moving_time_min, act.sport_type, act.name),
    pace: formatPaceOrSpeed(act.distance_km, act.moving_time_min, act.sport_type, act.name),
    relativeDate: formatRelativeDay(act.start_date_local || act.start_date || new Date(), language),
  }));

  return (
    <SafeAreaView className="flex-1 bg-theme-bg" edges={['top']}>
      <View className="px-4 my-6">
        <Text className="text-theme-text text-3xl font-extrabold">
          {t('activities.title', 'Activities')}
        </Text>
        <Text className="text-theme-muted text-sm mt-1">
          {t('activities.subtitle', 'Past workouts and synced sessions')}
        </Text>
      </View>

      <FlatList
        data={formattedActivities}
        keyExtractor={(item) => item.id}
        refreshing={loading}
        onRefresh={refreshActivities}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: tabBarInset }}
        ListFooterComponent={
          activities.some((a) => a.strava_url) ? <PoweredByStrava className="self-center my-3" /> : null
        }
        renderItem={({ item }) => (
          <Card variant="default" className="mb-3.5">
            <View className="flex-row items-center mb-3">
              <SportMedallion sport={item.type} title={item.title} size={40} className="mr-3" />
              <View className="flex-1">
                <Text numberOfLines={1} className="text-theme-text font-bold text-base">
                  {item.title}
                </Text>
                <GarminAttribution label={item.attribution} className="mt-0.5" />
                <Text className="text-theme-muted text-xs mt-0.5">
                  {item.relativeDate}
                </Text>
              </View>
            </View>

            {/* Metric Row with open styling (no nested boxes) */}
            <View className="flex-row items-center justify-between pt-2 border-t border-theme-border/40">
              <View className="flex-1">
                <StatValue
                  label={t('activities.distance', 'Distance')}
                  labelPosition="top"
                  value={item.distanceKm ? item.distanceKm.toFixed(1) : '0.0'}
                  unit="km"
                  size="md"
                  align="left"
                />
              </View>

              <View className="flex-1 items-center">
                <StatValue
                  label={t('activities.time', 'Time')}
                  labelPosition="top"
                  value={formatDuration(item.durationMin)}
                  size="md"
                  align="center"
                />
              </View>

              {item.paceParts ? (
                <View className="flex-1 items-end">
                  <StatValue
                    label={item.paceParts.label === 'SPEED' ? t('activities.speed') : t('activities.pace')}
                    labelPosition="top"
                    value={item.paceParts.value}
                    unit={item.paceParts.unit}
                    size="md"
                    align="right"
                  />
                </View>
              ) : null}
            </View>
          </Card>
        )}
      />
    </SafeAreaView>
  );
}
