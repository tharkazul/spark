import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { accentAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { CURRENT_TRAINING_RANGES, CurrentTrainingUnit, rangeLabel } from '../../utils/currentTraining';

/**
 * Onboarding step: what the athlete trains now, so the first weeks fit (ROO-67). Running goals are
 * asked in km, everything else in hours. The server turns the range into a starting point.
 */
export function OnboardingCurrentTrainingCard({
  unit,
  disabled,
  loading,
  completed,
  onBuild,
}: {
  unit: CurrentTrainingUnit;
  disabled?: boolean;
  loading?: boolean;
  completed?: boolean;
  /** null: the athlete skipped the question. */
  onBuild: (range: string | null) => void;
}) {
  const theme = useTheme();
  const { t } = useLanguage();
  const [range, setRange] = useState<string | null>(null);
  const locked = Boolean(disabled || completed);

  return (
    <View
      className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-4 shadow-sm"
      style={!completed ? { borderColor: accentAlpha(0.5) } : undefined}
    >
      <View className="gap-1">
        <Text className="text-theme-text font-bold text-sm">
          {t(unit === 'km' ? 'onboarding.currentTrainingKmTitle' : 'onboarding.currentTrainingHoursTitle')}
        </Text>
        <Text className="text-theme-muted text-xs">{t('onboarding.currentTrainingSubtitle')}</Text>
      </View>

      <View className="gap-2">
        {[0, 3].map((from) => (
          <View key={from} className="flex-row gap-2">
            {CURRENT_TRAINING_RANGES[unit].slice(from, from + 3).map((r) => {
              const selected = range === r;
              return (
                <Pressable
                  key={r}
                  disabled={locked}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setRange(r);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: locked }}
                  className="flex-1 items-center justify-center rounded-xl border border-theme-border bg-theme-bg"
                  style={[
                    { minHeight: 44 },
                    selected ? { borderColor: theme.tint, backgroundColor: accentAlpha(0.12) } : undefined,
                  ]}
                >
                  <Text className={`text-xs font-bold ${selected ? 'text-theme-accent' : 'text-theme-text'}`}>
                    {rangeLabel(r, unit)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      <View className="gap-1">
        <Pressable
          disabled={locked || !range}
          onPress={() => onBuild(range)}
          accessibilityRole="button"
          accessibilityState={{ disabled: locked || !range }}
          style={locked || !range ? { opacity: 0.5 } : undefined}
          className="w-full py-3.5 bg-theme-accent-strong rounded-xl items-center justify-center"
        >
          {loading && !completed ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-bold text-sm">{t('onboarding.buildPlanBtn')}</Text>
          )}
        </Pressable>
        {!completed ? (
          <Pressable
            disabled={locked}
            onPress={() => onBuild(null)}
            accessibilityRole="button"
            className="items-center justify-center"
            style={{ minHeight: 44 }}
          >
            <Text className="text-theme-muted font-bold text-sm">{t('onboarding.currentTrainingSkip')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
