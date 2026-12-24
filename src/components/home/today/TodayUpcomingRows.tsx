import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';

import { getSportColorKey, getSportGlyph } from '../../ui/SportMedallion';
import { phaseLabel } from '../../goal/seasonFormat';
import { useLanguage } from '../../../context/LanguageContext';
import { sportColor } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { DayAgenda } from '../../../types/dashboard';
import { BodyStatus, Season } from '../../../types/season';
import { calculateWorkoutDurationMinutes, formatDuration } from '../../../utils/format';

interface TodayUpcomingRowsProps {
  tomorrow?: DayAgenda;
  season: Season | null;
  bodyGoal?: BodyStatus | null;
  onOpenTomorrow: () => void;
  onOpenGoal?: () => void;
}

const isRest = (type?: string) => String(type || '').toUpperCase() === 'REST';

/** Whole days from today to a YYYY-MM-DD date, counted at noon so DST can't shift it. */
const daysUntil = (date: string) =>
  Math.round((new Date(String(date).slice(0, 10) + 'T12:00:00').getTime() - new Date().setHours(12, 0, 0, 0)) / 86400000);

/**
 * The bottom of the Today screen: tomorrow's session with its duration, and the goal countdown. When the
 * race is tomorrow the two are one row ("Tomorrow: Gouda 5k") with the finish flag.
 */
export function TodayUpcomingRows({ tomorrow, season, bodyGoal, onOpenTomorrow, onOpenGoal }: TodayUpcomingRowsProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';

  const goalName = season ? season.raceName : bodyGoal?.goalName;
  const goalDate = season ? season.raceDate : bodyGoal?.goalDate;
  const goalDays = goalDate ? daysUntil(goalDate) : season ? season.daysToRace : null;
  const raceTomorrow = Boolean(season && goalName && goalDays === 1);
  const showGoal = Boolean(goalName && goalDays !== null && goalDays > 1);

  const sessions = (tomorrow?.workouts || []).filter((w) => !isRest(w.type));
  const first = sessions[0];
  const firstDuration = first ? formatDuration(calculateWorkoutDurationMinutes(first)) : '';
  const firstMeta = first
    ? [
        // Plan titles often already lead with it ("40 min Easy Run").
        (first.title || '').includes(firstDuration) ? null : firstDuration,
        sessions.length > 1 ? t('home.tomorrowMore', { count: sessions.length - 1 }) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const tomorrowSummary = first
    ? first.title
    : (tomorrow?.workouts || []).length > 0
    ? t('home.tomorrowRest')
    : // Nothing at all, not even a Rest entry: not planned yet. On Sunday that's next
      // week, which the weekly planner makes at 20:00.
      new Date().getDay() === 0
    ? t('home.tomorrowPlanTonight')
    : t('home.tomorrowNotPlanned');

  const current = season?.currentWeek || null;
  const phase = current
    ? `${current.isRecovery ? t('goal.recoveryShort') : phaseLabel(t, current.phase)} · ${t('home.heroWeekOf', { n: current.index, total: current.total })}`
    : null;

  const tomorrowIcon = raceTomorrow ? (
    <MaterialCommunityIcons name="flag-checkered" size={26} color={theme.text} />
  ) : first ? (
    <MaterialCommunityIcons
      name={getSportGlyph(first.type || first.sport, first.title)}
      size={24}
      color={sportColor(getSportColorKey(first.type || first.sport, first.title), scheme)}
    />
  ) : (
    <Ionicons name={(tomorrow?.workouts || []).length > 0 ? 'moon' : 'calendar-outline'} size={22} color={theme.textSecondary} />
  );

  return (
    <View className="gap-y-3">
      {tomorrow ? (
        <Row
          icon={tomorrowIcon}
          title={t('home.tomorrowLine', { what: raceTomorrow ? goalName ?? '' : tomorrowSummary })}
          subtitle={[raceTomorrow && first && first.title !== goalName ? first.title : null, firstMeta].filter(Boolean).join(' · ') || null}
          onPress={onOpenTomorrow}
        />
      ) : null}
      {showGoal ? (
        <Row
          icon={<MaterialCommunityIcons name="flag-checkered" size={26} color={theme.text} />}
          title={t('home.heroDaysTo', { days: goalDays ?? 0, goal: goalName ?? '' })}
          subtitle={phase}
          onPress={onOpenGoal}
        />
      ) : null}
    </View>
  );
}

function Row({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string | null;
  onPress?: () => void;
}) {
  const theme = useTheme();
  return (
    <TouchableOpacity
      onPress={
        onPress
          ? () => {
              Haptics.selectionAsync();
              onPress();
            }
          : undefined
      }
      disabled={!onPress}
      activeOpacity={0.8}
      accessibilityRole={onPress ? 'button' : undefined}
      className="flex-row items-center gap-3.5 bg-theme-card border border-theme-border rounded-card px-4 py-4"
    >
      <View className="w-8 items-center">{icon}</View>
      <View className="flex-1">
        <Text className="text-base font-bold text-theme-text" numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text className="text-xs font-medium text-theme-muted mt-0.5" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {onPress ? <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} /> : null}
    </TouchableOpacity>
  );
}
