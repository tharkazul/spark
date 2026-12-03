import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import type { TrainingMethodKey } from '../../types/season';
import { METHOD_META } from '../../utils/trainingMethods';

/** The method a workout belongs to ("4×4"), on the workout rows; opens the method sheet. */
export function MethodChip({ method, onPress }: { method: TrainingMethodKey; onPress: () => void }) {
  const { t } = useLanguage();
  const theme = useTheme();
  return (
    <TouchableOpacity
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      activeOpacity={0.7}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      accessibilityRole="button"
      accessibilityLabel={t('trainingMethod.chipA11y', { name: t(`trainingMethod.name_${method}`) })}
      className="flex-row items-center gap-1 px-2 py-0.5 rounded-full bg-theme-accent/15"
    >
      <Ionicons name={METHOD_META[method].icon} size={11} color={theme.tint} />
      <Text className="text-[11px] font-bold text-theme-accent" numberOfLines={1}>
        {t(`trainingMethod.short_${method}`)}
      </Text>
    </TouchableOpacity>
  );
}
