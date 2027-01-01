import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { accentAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { recurringTrainingsApi } from '../../services/apiServices';
import { RecurringTraining } from '../../types/user';
import { RecurringTrainingSheet } from '../profile/RecurringTrainingSheet';

export type DayAvailability = { available: boolean; maxMinutes: number };
export type WeekAvailability = { [day: string]: DayAvailability };

export const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const NORMAL_OPTIONS = [30, 45, 60, 90];
const LONG_OPTIONS = [90, 120, 180, 240];

/** "45 min", "1 h", "1 h 30": shorter than formatDuration's "1 h 00" for whole hours. */
export function formatSessionLength(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m}` : `${h} h`;
}

interface Choice {
  days: string[];
  normalMinutes: number;
  longDay: string;
  longMinutes: number;
}

/** The athlete's choice as the availability map the planner reads. */
export function availabilityFromChoice({ days, normalMinutes, longDay, longMinutes }: Choice): WeekAvailability {
  const out: WeekAvailability = {};
  WEEK_DAYS.forEach((d) => {
    const on = days.includes(d);
    const minutes = !on ? 0 : d === longDay ? Math.max(longMinutes, normalMinutes) : normalMinutes;
    out[d] = { available: on, maxMinutes: minutes };
  });
  return out;
}

// Starting point: what a returning athlete saved before, otherwise six days of an hour with a
// two-hour Sunday. Every day used to default to 60 minutes, which left no room for a long run.
function initialChoice(saved: WeekAvailability | null | undefined): Choice {
  const fallback: Choice = { days: ['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], normalMinutes: 60, longDay: 'Sun', longMinutes: 120 };
  if (!saved || typeof saved !== 'object') return fallback;
  const onDays = WEEK_DAYS.filter((d) => saved[d]?.available !== false && (saved[d]?.maxMinutes ?? 0) > 0);
  if (onDays.length === 0) return fallback;
  const minutes = onDays.map((d) => saved[d].maxMinutes);
  const flatDefault = onDays.length === 7 && minutes.every((m) => m === 60);
  if (flatDefault) return fallback;
  const longest = onDays.reduce((a, b) => (saved[b].maxMinutes > saved[a].maxMinutes ? b : a));
  const others = onDays.filter((d) => d !== longest).map((d) => saved[d].maxMinutes);
  const normal = others.length ? Math.max(...others) : saved[longest].maxMinutes;
  const nearest = (value: number, options: number[]) =>
    options.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a));
  return {
    days: onDays,
    normalMinutes: nearest(normal, NORMAL_OPTIONS),
    longDay: longest,
    longMinutes: nearest(Math.max(saved[longest].maxMinutes, 90), LONG_OPTIONS),
  };
}

/**
 * Onboarding step: which days, how long on a normal day, and one longer day (ROO-49). The planner
 * never plans past these limits, so they're asked before the first plan is built. Fixed weekly
 * sessions (club hockey, run club) are saved as they're added and planned on their own day (ROO-70).
 */
export function OnboardingAvailabilityCard({
  saved,
  disabled,
  completed,
  onNext,
}: {
  saved?: WeekAvailability | null;
  disabled?: boolean;
  completed?: boolean;
  onNext: (availability: WeekAvailability, summary: string) => void;
}) {
  const theme = useTheme();
  const { t } = useLanguage();
  const [choice, setChoice] = useState<Choice>(() => initialChoice(saved));
  const [sessions, setSessions] = useState<RecurringTraining[]>([]);
  const [adding, setAdding] = useState(false);

  const loadSessions = () =>
    recurringTrainingsApi
      .getRecurringTrainings()
      .then((rows) => Array.isArray(rows) && setSessions(rows))
      .catch((err) => console.warn('Fixed sessions not loaded:', err?.message));
  useEffect(() => {
    loadSessions();
  }, []);

  const handleAdded = (day: string) => {
    loadSessions();
    // The day they already train on is a training day.
    setChoice((prev) => (prev.days.includes(day) ? prev : { ...prev, days: WEEK_DAYS.filter((d) => d === day || prev.days.includes(d)) }));
  };

  const removeSession = async (id: RecurringTraining['id']) => {
    Haptics.selectionAsync();
    try {
      await recurringTrainingsApi.deleteRecurringTraining(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch (err: any) {
      console.warn('Fixed session not removed:', err?.message);
    }
  };

  const dayShort = (d: string) => t(`days.${d.toLowerCase()}Short` as any) || d;
  const dayLong = (d: string) => t(`days.${d.toLowerCase()}` as any) || d;

  const toggleDay = (d: string) => {
    Haptics.selectionAsync();
    setChoice((prev) => {
      const days = prev.days.includes(d) ? prev.days.filter((x) => x !== d) : [...prev.days, d];
      const ordered = WEEK_DAYS.filter((x) => days.includes(x));
      // The long day moves to the last training day when it's switched off.
      const longDay = ordered.includes(prev.longDay as any) ? prev.longDay : ordered[ordered.length - 1] || prev.longDay;
      return { ...prev, days: ordered, longDay };
    });
  };

  const enoughDays = choice.days.length >= 2;
  const summary = useMemo(
    () =>
      t('onboarding.availabilityUser', {
        days: choice.days.length,
        minutes: formatSessionLength(choice.normalMinutes),
        day: dayShort(choice.longDay).slice(0, 3),
        long: formatSessionLength(choice.longMinutes),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [choice, t],
  );

  const chip = (selected: boolean) =>
    selected ? { borderColor: theme.tint, backgroundColor: accentAlpha(0.12) } : undefined;

  return (
    <View
      className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-4 shadow-sm"
      style={!completed ? { borderColor: accentAlpha(0.5) } : undefined}
    >
      <Text className="text-theme-text font-bold text-sm">{t('onboarding.availabilityTitle')}</Text>

      <View className="gap-2">
        <Text className="text-theme-text font-semibold text-xs">{t('onboarding.availabilityDaysLabel')}</Text>
        <View className="flex-row justify-between gap-1">
          {WEEK_DAYS.map((d) => {
            const on = choice.days.includes(d);
            return (
              <Pressable
                key={d}
                disabled={disabled}
                onPress={() => toggleDay(d)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={dayLong(d)}
                className="flex-1 items-center py-2.5 rounded-xl border border-theme-border bg-theme-bg"
                style={chip(on)}
              >
                <Text className={`text-[11px] font-bold ${on ? 'text-theme-accent' : 'text-theme-muted'}`}>
                  {dayShort(d).slice(0, 3)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {!enoughDays ? <Text className="text-xs text-semantic-error">{t('onboarding.availabilityDaysNeeded')}</Text> : null}
      </View>

      <View className="gap-2">
        <Text className="text-theme-text font-semibold text-xs">{t('onboarding.availabilityNormalLabel')}</Text>
        <View className="flex-row gap-2">
          {NORMAL_OPTIONS.map((m) => (
            <Pressable
              key={m}
              disabled={disabled}
              onPress={() => {
                Haptics.selectionAsync();
                setChoice((prev) => ({ ...prev, normalMinutes: m }));
              }}
              className="flex-1 items-center py-2 rounded-xl border border-theme-border bg-theme-bg"
              style={chip(choice.normalMinutes === m)}
            >
              <Text className="text-xs font-bold text-theme-text">{formatSessionLength(m)}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View className="gap-2">
        <Text className="text-theme-text font-semibold text-xs">{t('onboarding.availabilityLongLabel')}</Text>
        <View className="flex-row gap-1">
          {choice.days.map((d) => (
            <Pressable
              key={d}
              disabled={disabled}
              onPress={() => {
                Haptics.selectionAsync();
                setChoice((prev) => ({ ...prev, longDay: d }));
              }}
              className="flex-1 items-center py-2 rounded-xl border border-theme-border bg-theme-bg"
              style={chip(choice.longDay === d)}
            >
              <Text className="text-[11px] font-bold text-theme-text">{dayShort(d).slice(0, 3)}</Text>
            </Pressable>
          ))}
        </View>
        <View className="flex-row gap-2">
          {LONG_OPTIONS.map((m) => (
            <Pressable
              key={m}
              disabled={disabled}
              onPress={() => {
                Haptics.selectionAsync();
                setChoice((prev) => ({ ...prev, longMinutes: m }));
              }}
              className="flex-1 items-center py-2 rounded-xl border border-theme-border bg-theme-bg"
              style={chip(choice.longMinutes === m)}
            >
              <Text className="text-xs font-bold text-theme-text">{formatSessionLength(m)}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View className="gap-1">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="flex-1 text-theme-text font-semibold text-xs">{t('onboarding.fixedSessionsLabel')}</Text>
          <Pressable
            disabled={disabled}
            onPress={() => {
              Haptics.selectionAsync();
              setAdding(true);
            }}
            accessibilityRole="button"
            hitSlop={6}
            className="flex-row items-center gap-1 px-3 py-2 rounded-xl border border-theme-border bg-theme-bg"
          >
            <Ionicons name="add" size={14} color={theme.tint} />
            <Text className="text-xs font-bold text-theme-accent">{t('recurring.add')}</Text>
          </Pressable>
        </View>
        {sessions.map((s) => (
          <View key={String(s.id)} className="flex-row items-center gap-2" style={{ minHeight: 40 }}>
            <Text className="text-xs font-bold text-theme-accent">{dayShort(s.day_of_week).slice(0, 3)}</Text>
            <Text className="flex-1 text-xs font-bold text-theme-text" numberOfLines={1}>
              {s.title}
            </Text>
            <Text className="text-xs text-theme-muted">{formatSessionLength(s.duration_minutes)}</Text>
            <Pressable
              disabled={disabled}
              onPress={() => removeSession(s.id)}
              accessibilityRole="button"
              accessibilityLabel={`${t('benchmarks.remove')}: ${s.title}`}
              hitSlop={10}
            >
              <Ionicons name="close" size={16} color={theme.textSecondary} />
            </Pressable>
          </View>
        ))}
      </View>
      <RecurringTrainingSheet visible={adding} onClose={() => setAdding(false)} onSaved={handleAdded} />

      <Pressable
        disabled={disabled || !enoughDays}
        onPress={() => onNext(availabilityFromChoice(choice), summary)}
        className={`flex-row items-center justify-center gap-x-2 py-3.5 rounded-xl ${enoughDays ? 'bg-theme-accent-strong' : 'bg-theme-border'}`}
        style={disabled ? { opacity: 0.6 } : undefined}
      >
        <Text className="text-white font-bold text-sm">
          {completed ? t('onboarding.availabilityUpdateBtn') : t('onboarding.availabilityNextBtn')}
        </Text>
        {completed ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
      </Pressable>
    </View>
  );
}
