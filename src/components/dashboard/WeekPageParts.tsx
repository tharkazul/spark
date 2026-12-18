import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';

import { SemanticColors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { DayAgenda, WorkoutItem } from '../../types/dashboard';

const isRest = (type?: string) => String(type || '').toUpperCase() === 'REST';

// Stands in for the done count in the translated summary, so the number can be drawn large
// wherever the language puts it ("2 of 7 done", "2 van 7 voltooid").
const COUNT_MARK = '⁣';

/**
 * Top of the Week page, under the day circles: "2 of 7 done · 224 rooka planned" with the
 * count large, one bar segment per planned session (green once done), and the button
 * that sends the whole week to the watch.
 */
export function WeekProgressSummary({
  workouts,
  points,
  sendWeek,
}: {
  /** The week's planned sessions (no rest entries), Monday first. */
  workouts: WorkoutItem[];
  points: number;
  /** Shown when a watch is connected and the week holds sessions. */
  sendWeek?: { onPress: () => void; loading: boolean; sent: boolean } | null;
}) {
  const { t } = useLanguage();
  const theme = useTheme();
  const done = workouts.filter((w) => w.isCompleted).length;
  const summary = t('dashboard.weekSummary', '{done} of {total} done · {points} rooka planned', {
    done: COUNT_MARK,
    total: workouts.length,
    points,
  });
  const [before, after] = summary.includes(COUNT_MARK) ? summary.split(COUNT_MARK) : ['', ` ${summary}`];

  return (
    <View>
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-sm font-semibold text-theme-muted" numberOfLines={1}>
          {before}
          <Text
            className="text-2xl font-extrabold"
            style={{ color: done > 0 ? SemanticColors.success.main : theme.text, fontVariant: ['tabular-nums'] }}
          >
            {done}
          </Text>
          {after}
        </Text>
        {sendWeek ? (
          <TouchableOpacity
            onPress={sendWeek.onPress}
            disabled={sendWeek.loading}
            hitSlop={6}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityState={{ busy: sendWeek.loading }}
            accessibilityLabel={sendWeek.sent ? t('dashboard.devicesSynced', 'Sent ✓') : t('dashboard.weekSendAll', 'Send the week to your device')}
            style={{ width: 40, height: 40, borderRadius: 20 }}
            className="items-center justify-center bg-theme-inset"
          >
            {sendWeek.loading ? (
              <ActivityIndicator size="small" color={theme.text} />
            ) : (
              <Ionicons
                name={sendWeek.sent ? 'checkmark-circle' : 'watch-outline'}
                size={20}
                color={sendWeek.sent ? SemanticColors.success.main : theme.text}
              />
            )}
          </TouchableOpacity>
        ) : null}
      </View>
      {workouts.length > 0 ? (
        <View className="flex-row mt-2" style={{ gap: 4 }}>
          {workouts.map((w) => (
            <View
              key={w.id}
              style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: w.isCompleted ? SemanticColors.success.main : theme.inset }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The days of this week before today, folded into one row ("✓ 2 completed") so the
 * page opens on today. Tapping it shows or hides them.
 */
export function EarlierDaysToggle({ days, open, onToggle }: { days: DayAgenda[]; open: boolean; onToggle: () => void }) {
  const { t } = useLanguage();
  const theme = useTheme();
  const planned = days.flatMap((d) => d.workouts.filter((w) => !isRest(w.type)));
  const extra = days.reduce((n, d) => n + (d.unplannedActivities || []).length, 0);
  const done = planned.filter((w) => w.isCompleted).length + extra;
  const missed = planned.filter((w) => !w.isCompleted).length;
  const parts = [
    done > 0 ? t('dashboard.weekEarlierDone', '{count} completed', { count: done }) : null,
    missed > 0 ? t('dashboard.weekEarlierMissed', '{count} missed', { count: missed }) : null,
  ].filter(Boolean);
  const label = parts.length > 0 ? parts.join(' · ') : t('dashboard.weekEarlier', 'Earlier this week');

  return (
    <TouchableOpacity
      onPress={() => {
        Haptics.selectionAsync();
        onToggle();
      }}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      className="flex-row items-center gap-2.5 bg-theme-card border border-theme-border rounded-card px-4 h-[52px]"
    >
      <Ionicons
        name={missed === 0 && done > 0 ? 'checkmark-circle' : 'time-outline'}
        size={20}
        color={missed === 0 && done > 0 ? SemanticColors.success.main : theme.textSecondary}
      />
      <Text className="flex-1 text-base font-bold text-theme-text" numberOfLines={1}>
        {label}
      </Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-forward'} size={18} color={theme.textSecondary} />
    </TouchableOpacity>
  );
}
