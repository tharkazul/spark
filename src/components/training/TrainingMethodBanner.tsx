import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { ScalePressable } from '../ui/ScalePressable';
import { useLanguage } from '../../context/LanguageContext';
import { useSeason } from '../../context/SeasonStore';
import { useTheme } from '@/hooks/use-theme';
import { METHOD_META, isMethodKey } from '../../utils/trainingMethods';
import { BlockProgress, TrainingMethodSheet } from './TrainingMethodSheet';

/**
 * "Your training block: Norwegian 4×4, week 3 of 6" above the week's plan. Hidden when there is
 * no block (taper, race week, before the first plan with one).
 */
export function TrainingMethodBanner() {
  const { t } = useLanguage();
  const theme = useTheme();
  const { data } = useSeason();
  const [open, setOpen] = useState(false);
  const block = data?.trainingMethod?.method;
  if (!block || !isMethodKey(block.key)) return null;

  return (
    <>
      <ScalePressable
        activeScale={0.98}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${t('trainingMethod.blockLabel')}: ${t(`trainingMethod.name_${block.key}`)}, ${t('trainingMethod.weekOf', { week: block.weekOfBlock, weeks: block.weeks })}`}
        className="flex-row items-center gap-3 p-3.5 bg-theme-card border border-theme-border rounded-tile"
      >
        <View className="w-10 h-10 rounded-full bg-theme-accent/15 items-center justify-center">
          <Ionicons name={METHOD_META[block.key].icon} size={19} color={theme.tint} />
        </View>
        <View className="flex-1">
          <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted">
            {t('trainingMethod.blockLabel')}
          </Text>
          <View className="flex-row items-baseline justify-between gap-2 mt-0.5">
            <Text className="flex-1 text-[15px] font-bold text-theme-text" numberOfLines={1}>
              {t(`trainingMethod.name_${block.key}`)}
            </Text>
            <Text style={{ fontVariant: ['tabular-nums'] }} className="text-[13px] font-bold text-theme-muted">
              {t('trainingMethod.weekOf', { week: block.weekOfBlock, weeks: block.weeks })}
            </Text>
          </View>
          <View className="mt-2">
            <BlockProgress week={block.weekOfBlock} weeks={block.weeks} color={theme.tint} />
          </View>
        </View>
        <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
      </ScalePressable>
      <TrainingMethodSheet method={open ? block.key : null} from="banner" onClose={() => setOpen(false)} />
    </>
  );
}
