import React, { useState } from 'react';
import { useTheme } from '@/hooks/use-theme';
import { View, Text, TouchableOpacity, Switch, Alert } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Card } from '../ui/Card';
import { useUser } from '../../context/UserStore';
import { healthApi } from '../../services/apiServices';
import { useLanguage } from '../../context/LanguageContext';

interface CycleTrackingWidgetProps {
  avgCycleLength?: number;
}

export const CycleTrackingWidget: React.FC<CycleTrackingWidgetProps> = ({
  avgCycleLength = 28,
}) => {
  const theme = useTheme();
  const { t } = useLanguage();
  const { user, updateUser } = useUser();
  const [loading, setLoading] = useState(false);

  const normalizedGender = (user?.gender || '').trim().toLowerCase();
  const isFemale = normalizedGender === 'female';

  // Only show cycle tracking for Female athletes, or athletes who explicitly enabled it.
  // "Prefer not to share", "Male", and unset profiles stay clean instead of defaulting to Day 1 Menstrual Phase.
  if (!isFemale && user?.cycle_tracking_enabled !== true) {
    return null;
  }

  const isEnabled = user?.cycle_tracking_enabled !== false;

  // Compute current cycle day & phase from user.last_cycle_start in local calendar days
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const lastStartStr = user?.last_cycle_start || todayStr;

  const parseLocalDay = (ymd: string) => {
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return new Date(y, m - 1, d);
  };

  const startDate = parseLocalDay(lastStartStr);
  const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const rawDiffDays = Math.max(0, Math.round((todayDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)));
  const cycleDay = (rawDiffDays % avgCycleLength) + 1;

  // Phase determination logic
  let phaseName = t('cyclePhases.follicular');
  let phaseDesc = t('cyclePhases.defaultDesc');
  let phaseColor = '#10B981'; // Emerald
  let phaseIcon = 'flash-outline';

  if (cycleDay >= 1 && cycleDay <= 5) {
    phaseName = t('cyclePhases.menstrual');
    phaseDesc = t('cyclePhases.menstrualDesc');
    phaseColor = '#EF4444'; // Red
    phaseIcon = 'water-outline';
  } else if (cycleDay >= 6 && cycleDay <= 13) {
    phaseName = t('cyclePhases.follicular');
    phaseDesc = t('cyclePhases.follicularDesc');
    phaseColor = '#3B82F6'; // Blue
    phaseIcon = 'trending-up-outline';
  } else if (cycleDay === 14) {
    phaseName = t('cyclePhases.ovulatory');
    phaseDesc = t('cyclePhases.ovulatoryDesc');
    phaseColor = '#F59E0B'; // Amber
    phaseIcon = 'sparkles-outline';
  } else {
    phaseName = t('cyclePhases.luteal');
    phaseDesc = t('cyclePhases.lutealDesc');
    phaseColor = '#8B5CF6'; // Purple
    phaseIcon = 'moon-outline';
  }

  const handleLogPeriodToday = async () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setLoading(true);
    try {
      await healthApi.logCycleStart(todayStr);
      await updateUser({
        last_cycle_start: todayStr,
        cycle_tracking_enabled: true,
      });
    } catch (err: any) {
      // Fallback local update if offline
      await updateUser({
        last_cycle_start: todayStr,
        cycle_tracking_enabled: true,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleToggleEnable = async (val: boolean) => {
    Haptics.selectionAsync();
    try {
      await healthApi.logCycleStart(user?.last_cycle_start || todayStr);
    } catch (_) {}
    await updateUser({ cycle_tracking_enabled: val });
  };

  // SVG Progress Ring calculations
  const size = 110;
  const strokeWidth = 8;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const progressPct = Math.min(100, Math.max(0, (cycleDay / avgCycleLength) * 100));
  const strokeDashoffset = circumference - (circumference * progressPct) / 100;

  if (!isEnabled) {
    return (
      <Card className="mb-4 bg-theme-card p-4">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-x-3">
            <View className="w-9 h-9 rounded-full bg-theme-bg items-center justify-center mr-3">
              <Ionicons name="sparkles-outline" size={18} color="#8E9BA4" />
            </View>
            <View>
              <Text className="text-xs font-bold text-theme-muted">
                {t('progress.hormonalCycleTracking')}
              </Text>
              <Text className="text-sm font-bold text-theme-text mt-0.5">
                {t('progress.disabledOff')}
              </Text>
            </View>
          </View>
          <Switch
            value={false}
            onValueChange={handleToggleEnable}
            trackColor={{ false: theme.border, true: theme.accentStrong }}
            ios_backgroundColor={theme.border}
          />
        </View>
      </Card>
    );
  }

  return (
    <Card className="mb-4 bg-theme-card">
      {/* Header */}
      <View className="flex-row items-center justify-between mb-3">
        <View className="flex-row items-center gap-x-2">
          <View className="w-2.5 h-2.5 rounded-full mr-2" style={{ backgroundColor: phaseColor }} />
          <Text className="text-xs font-bold text-theme-muted">
            {t('progress.cycleTrackingTitle')}
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => handleToggleEnable(false)}
          className="px-2 py-1 bg-theme-bg rounded-lg"
        >
          <Text className="text-xs font-bold text-theme-muted">{t('progress.disable')}</Text>
        </TouchableOpacity>
      </View>

      {/* Main Gauge + Info */}
      <View className="flex-row items-center bg-theme-bg/60 p-4 rounded-2xl mb-3">
        {/* SVG Ring */}
        <View className="items-center justify-center relative mr-4">
          <Svg width={size} height={size}>
            <G rotation="-90" origin={`${size / 2}, ${size / 2}`}>
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                stroke="#2A343D"
                strokeWidth={strokeWidth}
                fill="transparent"
              />
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                stroke={phaseColor}
                strokeWidth={strokeWidth}
                strokeDasharray={`${circumference} ${circumference}`}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                fill="transparent"
              />
            </G>
          </Svg>

          <View className="absolute inset-0 items-center justify-center">
            <Text className="text-base font-extrabold text-theme-text">{t('common.today')}</Text>
            <Text className="text-xs font-bold text-theme-muted">{cycleDay} / {avgCycleLength}</Text>
          </View>
        </View>

        {/* Details */}
        <View className="flex-1">
          <View className="flex-row items-center gap-x-1.5 mb-1">
            <Ionicons name={phaseIcon as any} size={15} color={phaseColor} style={{ marginRight: 4 }} />
            <Text className="text-sm font-extrabold text-theme-text">{phaseName}</Text>
          </View>
          <Text className="text-xs text-theme-muted leading-4 mb-2">{phaseDesc}</Text>

          <TouchableOpacity
            onPress={handleLogPeriodToday}
            disabled={loading}
            className="self-start px-3 py-1.5 bg-theme-accent/15 border border-theme-accent/30 rounded-lg flex-row items-center gap-x-1"
          >
            <Ionicons name="add-circle-outline" size={14} color={theme.tint} style={{ marginRight: 4 }} />
            <Text className="text-xs font-bold text-theme-accent">{t('progress.logPeriodToday')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* AI Coach Integration Banner */}
      <View className="flex-row items-center bg-semantic-success/10 p-2.5 rounded-xl">
        <Ionicons name="analytics-outline" size={16} color="#10B981" style={{ marginRight: 6 }} />
        <Text className="text-xs font-semibold text-semantic-success flex-1 ml-1 font-rajdhani">
          {t('progress.cycleCoachSyncBanner')}
        </Text>
      </View>
    </Card>
  );
};
