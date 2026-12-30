import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { accentAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { calculateWorkoutDurationMinutes } from '../../utils/format';
import { PlanOverview, seasonHighlights } from '../../utils/planOverview';
import { SeasonBars } from '../goal/SeasonBars';
import { formatVolume } from '../goal/seasonFormat';
import { TodayActionButton } from '../home/today/TodayControls';
import { SportArtThumb } from '../ui/SportArtThumb';
import { formatSessionLength, WEEK_DAYS, WeekAvailability } from './OnboardingAvailabilityCard';

export type PlanAnswer = 'days' | 'goal';

/**
 * The end of onboarding (ROO-72): the road to race day, or the first week without a race, with the
 * answers it was made from. All numbers come from the server.
 */
export function OnboardingPlanCard({
  overview,
  availability,
  goalLabel,
  formatDate,
  canChange,
  disabled,
  completed,
  onChange,
  onStart,
}: {
  overview: PlanOverview;
  availability: WeekAvailability;
  goalLabel: string;
  formatDate: (date: string) => string;
  canChange: boolean;
  disabled?: boolean;
  completed?: boolean;
  onChange: (answer: PlanAnswer) => void;
  onStart: () => void;
}) {
  const theme = useTheme();
  const { t } = useLanguage();
  const { season, firstWeek } = overview;

  const dayShort = (d: string) => t(`days.${d.toLowerCase()}Short`);
  const days = WEEK_DAYS.filter((d) => availability[d]?.available !== false && (availability[d]?.maxMinutes ?? 0) > 0);
  const longDay = days.length ? days.reduce((a, b) => (availability[b].maxMinutes > availability[a].maxMinutes ? b : a)) : null;

  const answers: { key: string; answer: PlanAnswer; label: string; value: string }[] = [
    { key: 'days', answer: 'days', label: t('onboarding.availabilityDaysLabel'), value: days.map((d) => dayShort(d)).join(' ') },
    ...(longDay
      ? [
          {
            key: 'long',
            answer: 'days' as const,
            label: t('onboarding.availabilityLongLabel'),
            value: `${t(`days.${longDay.toLowerCase()}`)} · ${formatSessionLength(availability[longDay].maxMinutes)}`,
          },
        ]
      : []),
    { key: 'goal', answer: 'goal', label: t('onboarding.planGoal'), value: goalLabel },
  ];
  const highlights = season ? seasonHighlights(season) : null;

  return (
    <View
      className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-4 shadow-sm"
      style={!completed ? { borderColor: accentAlpha(0.5) } : undefined}
    >
      {season && highlights ? (
        <>
          <View className="gap-0.5">
            <Text className="text-theme-text font-extrabold text-lg">{season.raceName}</Text>
            <Text className="text-theme-muted text-xs">
              {formatDate(season.raceDate)} ·{' '}
              {season.weeks.length === 1 ? t('onboarding.planWeekOne') : t('onboarding.planWeeks', { n: season.weeks.length })}
            </Text>
          </View>
          <SeasonBars season={season} height={104} />
          <View className="flex-row gap-2">
            {[
              { label: t('onboarding.planFirstWeek'), week: highlights.first },
              { label: t('onboarding.planBiggestWeek'), week: highlights.biggest },
            ].map(({ label, week }) => (
              <View key={label} className="flex-1 bg-theme-inset rounded-inset p-3 gap-0.5">
                <Text className="text-theme-muted text-xs">{label}</Text>
                <Text className="text-theme-text font-extrabold text-lg">{formatVolume(week.volume, week.unit)}</Text>
              </View>
            ))}
          </View>
        </>
      ) : (
        <View className="gap-3">
          <Text className="text-theme-text font-extrabold text-lg">{t('onboarding.planFirstWeekTitle')}</Text>
          {firstWeek.map((w) => (
            <View key={String(w.id)} className="flex-row items-center gap-3">
              <SportArtThumb sport={w.sport} title={w.description} size={38} radius={10} />
              <View className="flex-1">
                <Text className="text-theme-text font-bold text-sm" numberOfLines={1}>
                  {w.description}
                </Text>
                <Text className="text-theme-muted text-xs">
                  {t(`days.${WEEK_DAYS[(new Date(`${String(w.date).slice(0, 10)}T12:00:00Z`).getUTCDay() + 6) % 7].toLowerCase()}`)} ·{' '}
                  {formatSessionLength(calculateWorkoutDurationMinutes(w))}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}

      <View className="border-t border-theme-border">
        {answers.map(({ key, answer, label, value }) => (
          <Pressable
            key={key}
            disabled={!canChange || disabled || completed}
            onPress={() => onChange(answer)}
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${value}`}
            className="flex-row items-center gap-2 border-b border-theme-border active:opacity-70"
            style={{ minHeight: 44 }}
          >
            <Text className="text-theme-muted text-xs">{label}</Text>
            <Text className="flex-1 text-theme-text font-bold text-xs text-right" numberOfLines={1}>
              {value}
            </Text>
            {canChange && !completed ? <Ionicons name="pencil" size={13} color={theme.tint} /> : null}
          </Pressable>
        ))}
      </View>

      {!completed ? (
        <TodayActionButton label={t('onboarding.planStart')} icon="arrow-forward" disabled={disabled} onPress={onStart} />
      ) : null}
    </View>
  );
}
