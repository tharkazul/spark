import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/use-theme';
import { Card } from '../ui/Card';
import { GarminAttribution, garminHealthLabel } from '../ui/GarminAttribution';
import { AppleHealthDailyBiometrics } from '../../services/appleHealthService';
import { useLanguage } from '../../context/LanguageContext';

interface SonarSleepCardProps {
  biometrics: AppleHealthDailyBiometrics | null | undefined;
}

function formatDuration(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return '0m';
  const t = Math.round(minutes); // whole first: 7h 60m is 8h
  const h = Math.floor(t / 60);
  const m = t % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export const SonarSleepCard: React.FC<SonarSleepCardProps> = ({ biometrics }) => {
  const { t } = useLanguage();
  const theme = useTheme();

  if (!biometrics || !biometrics.sleep_minutes || biometrics.sleep_minutes <= 0) {
    return null;
  }

  const totalMin = Math.round(biometrics.sleep_minutes);
  const deepMin = Math.round(biometrics.sleep_deep_minutes || 0);
  const remMin = Math.round(biometrics.sleep_rem_minutes || 0);
  const coreMin = Math.round(biometrics.sleep_core_minutes || 0);
  const awakeMin = Math.round(biometrics.sleep_awake_minutes || 0);

  // Target baseline: 8 hours (480 mins)
  const targetMin = 480;
  const progressPct = Math.min(100, Math.round((totalMin / targetMin) * 100));

  // Circular Dial Geometry
  const size = 104;
  const strokeWidth = 8;
  const center = size / 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (circumference * Math.min(progressPct, 100)) / 100;

  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;

  // The night as one bar: each stage's share of the time in bed. These used to
  // be four bars, each against its own maximum (deep 120, light 280, awake 60
  // min), so 1h 50m awake and 5h 28m light both filled their bar and read as
  // equal. Order: the two columns of the legend read Deep, Light / REM, Awake.
  const stages = [
    { label: t('progress.deepSleep'), minutes: deepMin, color: '#6366F1' },
    { label: t('progress.lightCoreSleep'), minutes: coreMin, color: '#38BDF8' },
    { label: t('progress.remSleep'), minutes: remMin, color: '#A855F7' },
    { label: t('progress.timeAwake'), minutes: awakeMin, color: '#F59E0B' },
  ];
  const inBedMin = totalMin + awakeMin;
  // Some sources only report the total; then there's nothing to split.
  const hasStages = deepMin + coreMin + remMin > 0;

  return (
    <Card className="bg-theme-card p-4 border border-theme-border">
      {/* Header */}
      <View className="flex-row items-center justify-between mb-3">
        <View className="flex-row items-center gap-2">
          <Ionicons name="moon-outline" size={16} color="#818CF8" />
          <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider">
            {t('progress.sleepAnalysis')}
          </Text>
        </View>
        <View className="px-2 py-0.5 rounded-full bg-indigo-500/10">
          <Text className="text-[10px] font-bold text-indigo-400 tabular-nums">
            {t('progress.goal8h', { pct: progressPct })}
          </Text>
        </View>
      </View>
      <GarminAttribution label={garminHealthLabel([biometrics])} className="-mt-2 mb-3" />

      {/* Main Content: Left Ring + Right Stages */}
      <View className="flex-row items-center gap-4 bg-theme-inset rounded-inset p-3">
        {/* Left Circular Ring */}
        <View className="items-center justify-center relative" style={{ width: size, height: size }}>
          <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            {/* Background Track */}
            <Circle
              cx={center}
              cy={center}
              r={radius}
              stroke={theme.border}
              strokeWidth={strokeWidth}
              fill="none"
            />
            {/* Active Progress */}
            <Circle
              cx={center}
              cy={center}
              r={radius}
              stroke="#818CF8"
              strokeWidth={strokeWidth}
              strokeDasharray={`${circumference} ${circumference}`}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              fill="none"
              transform={`rotate(-90 ${center} ${center})`}
            />
          </Svg>
          {/* Center Text */}
          <View className="absolute items-center justify-center">
            <View className="flex-row items-baseline">
              {hours > 0 && (
                <>
                  <Text className="text-xl font-bold font-rajdhani text-theme-text tabular-nums">{hours}</Text>
                  <Text className="text-[11px] font-semibold text-theme-muted mr-0.5">h</Text>
                </>
              )}
              <Text className="text-xl font-bold font-rajdhani text-theme-text tabular-nums">{mins}</Text>
              <Text className="text-[11px] font-semibold text-theme-muted">m</Text>
            </View>
            <Text className="text-[10px] font-semibold text-theme-muted">
              {t('progress.asleep')}
            </Text>
          </View>
        </View>

        {/* Right: the night as one stacked bar, then each stage */}
        {hasStages && (
          <View className="flex-1">
            <View className="flex-row justify-between items-baseline">
              <Text className="text-xs text-theme-muted">{t('progress.inBed')}</Text>
              <Text className="text-sm font-bold font-rajdhani text-theme-text tabular-nums">{formatDuration(inBedMin)}</Text>
            </View>
            <View className="flex-row h-2.5 rounded-full overflow-hidden mt-1.5" style={{ gap: 2 }}>
              {stages
                .filter((stage) => stage.minutes > 0)
                .map((stage) => (
                  <View key={stage.label} style={{ flex: stage.minutes, backgroundColor: stage.color }} />
                ))}
            </View>
            <View className="flex-row flex-wrap mt-3" style={{ rowGap: 8 }}>
              {stages.map((stage) => (
                <View key={stage.label} className="w-1/2 pr-2">
                  <View className="flex-row items-center gap-1.5">
                    <View className="w-2 h-2 rounded-full" style={{ backgroundColor: stage.color }} />
                    <Text className="text-[11px] text-theme-muted font-medium flex-shrink" numberOfLines={1}>
                      {stage.label}
                    </Text>
                  </View>
                  <Text
                    className={`text-[15px] font-bold font-rajdhani tabular-nums ml-3.5 ${stage.minutes > 0 ? 'text-theme-text' : 'text-theme-muted'}`}
                  >
                    {formatDuration(stage.minutes)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}
      </View>
    </Card>
  );
};
