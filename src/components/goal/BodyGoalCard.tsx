import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';

import { Card } from '../ui/Card';
import { WeightPathChart } from './WeightPathChart';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { BodyStatus, GoalStatusKind } from '../../types/season';

const STATUS_COLOR: Record<GoalStatusKind, string> = {
  on_track: '#22C55E',
  within_reach: '#0EA5E9',
  ambitious: '#F59E0B',
  building: '#8B5CF6',
};

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}`;

/**
 * Body-weight goal: where you are against where you're going, how it's going
 * in a word, and the trend. It used to name the goal three times (its name,
 * "Working towards 95 kg", and "106.7 → 95 kg"); the numbers alone say it.
 */
export function BodyGoalCard({
  status,
  onEdit,
}: {
  status: BodyStatus;
  onEdit?: () => void;
}) {
  const { t } = useLanguage();
  const theme = useTheme();
  const color = STATUS_COLOR[status.status];
  // "building" means there isn't a trend to judge yet, so it gets no word.
  const statusWord = status.currentKg !== null && status.status !== 'building' ? t(`goal.weightStatus_${status.status}`) : '';
  const rates =
    status.ratePerWeek !== null && status.ratePerWeek !== undefined && status.neededPerWeek !== null && status.neededPerWeek !== undefined
      ? t('goal.bodyRates', { rate: signed(status.ratePerWeek), needed: signed(status.neededPerWeek) })
      : '';

  return (
    <Card>
      <View className="flex-row items-center gap-2.5">
        <Ionicons name="scale-outline" size={20} color={color} />
        {status.currentKg !== null ? (
          <Text className="flex-1">
            <Text className="text-3xl font-bold text-theme-text font-rajdhani tabular-nums">{status.currentKg}</Text>
            <Text className="text-base font-semibold text-theme-muted"> → {status.targetKg} kg</Text>
          </Text>
        ) : (
          <Text className="flex-1 text-base font-bold text-theme-text">{t('goal.bodyNoData')}</Text>
        )}
        {onEdit && (
          <TouchableOpacity
            onPress={onEdit}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            className="w-9 h-9 rounded-full items-center justify-center border border-theme-border"
            activeOpacity={0.7}
            accessibilityLabel={t('goals.editGoals', 'Edit Goals')}
          >
            <Ionicons name="pencil" size={14} color={theme.textSecondary} />
          </TouchableOpacity>
        )}
      </View>
      {statusWord || rates ? (
        <Text className="text-xs text-theme-muted mt-1.5">
          {statusWord ? <Text className="font-bold" style={{ color }}>{statusWord}</Text> : null}
          {statusWord && rates ? ' · ' : ''}
          {rates}
        </Text>
      ) : null}
      {status.status === 'ambitious' && <Text className="text-xs text-theme-muted mt-1">{t('goal.bodyAmbitiousNote')}</Text>}
      {status.trend.length >= 2 && status.goalDate ? (
        <WeightPathChart points={status.trend} targetKg={status.targetKg} goalDate={status.goalDate} color={color} />
      ) : null}
    </Card>
  );
}
