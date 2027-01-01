import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router/react-navigation';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useMemo, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { GarminAttribution, garminHealthLabel } from '../../ui/GarminAttribution';
import { RecoveryMetricSheet } from '../../health/RecoveryMetricSheet';
import { useActivities } from '../../../context/ActivityStore';
import { useHealth } from '../../../context/HealthStore';
import { useLanguage } from '../../../context/LanguageContext';
import { SemanticColors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  AppleHealthDailyBiometrics,
  RecoveryTrend,
  computeCardiovascularStrain,
  fetchRecoveryHistoryFromServer,
  fetchTodayBiometricsFromServer,
  getCachedTodayBiometrics,
  hrvIn,
  latestHrvSource,
} from '../../../services/appleHealthService';
import { keepIfSame } from '../../../utils/keepIfSame';
import { computeReadinessScore, readinessBand } from '../../../utils/readinessScore';
import { RecoveryMetricKey, napLabel } from '../../../utils/recoveryMetric';

interface TodayRecoverySectionProps {
  /** Asks the coach to adjust today's session when recovery is low. */
  onAskAdjust: () => void;
  /** Today has no session planned: no "adjust today" prompt. */
  isRestDay?: boolean;
  /** Sends a question to the coach, from a tile's detail sheet. */
  onAskCoach?: (question: string) => void;
  /** Opens the full readiness breakdown (Progress). */
  onOpenReadiness?: () => void;
}

type Tone = 'good' | 'warn' | null;

const DOT_COLOR = { good: SemanticColors.success.main, warn: SemanticColors.warning.main } as const;

const avg = (values: number[]) => (values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** One sentence for the biggest trend reason, or null when the trend added nothing. */
function trendReason(trend: RecoveryTrend, t: (key: string, params?: Record<string, string | number>) => string): string | null {
  const sleep = (minutes: number) => {
    const t = Math.round(minutes); // whole first: 7h 60m is 8h 00m
    return `${Math.floor(t / 60)}h ${String(t % 60).padStart(2, '0')}m`;
  };
  switch (trend.reasons[0]) {
    case 'sleepDebt':
      return t('home.recoveryWhySleepDebt', { short: sleep(Math.round((trend.sleepDebtMin ?? 0) / 5) * 5) });
    case 'hrvDrop':
      return t('home.recoveryWhyHrvDrop', { pct: Math.round(Math.abs(trend.hrvWeekChange ?? 0) * 100) });
    case 'hrvSwings':
      return t('home.recoveryWhyHrvSwings');
    case 'rhrRise':
      return t('home.recoveryWhyRhrRise', { delta: Math.round(trend.rhrWeekDelta ?? 0) });
    default:
      return null;
  }
}

/**
 * Recovery on the Today screen: the readiness score as a ring (the same number as
 * Progress), then last night's sleep, HRV and resting heart rate. Each tile's dot compares
 * today with the athlete's last 7 days, with the thresholds the old Home tiles used.
 */
export function TodayRecoverySection({ onAskAdjust, isRestDay = false, onAskCoach, onOpenReadiness }: TodayRecoverySectionProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const { niggles } = useHealth();
  const { activities } = useActivities();
  const [today, setToday] = useState<AppleHealthDailyBiometrics | null>(null);
  const [recent, setRecent] = useState<AppleHealthDailyBiometrics[]>([]);
  const [openMetric, setOpenMetric] = useState<RecoveryMetricKey | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      getCachedTodayBiometrics()
        .then((cached) => {
          if (active && cached) setToday((prev) => prev || cached);
        })
        .catch(() => {});

      Promise.all([fetchTodayBiometricsFromServer(), fetchRecoveryHistoryFromServer()])
        .then(([todayRow, recentRows]) => {
          if (!active) return;
          // Same numbers as last time: keep them, so the screen doesn't redraw on every visit.
          if (todayRow) setToday(keepIfSame<AppleHealthDailyBiometrics | null>(todayRow));
          setRecent(keepIfSame(recentRows || []));
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [])
  );

  const view = useMemo(() => {
    if (!today && recent.length === 0) return null;

    // Merge recent + today by date so partial rows never drop existing measurements.
    const byDate = new Map<string, AppleHealthDailyBiometrics>();
    for (const r of recent) {
      if (r?.date) byDate.set(r.date, { ...r });
    }
    if (today?.date) {
      const merged: AppleHealthDailyBiometrics = { ...(byDate.get(today.date) || ({ date: today.date } as AppleHealthDailyBiometrics)) };
      (Object.keys(today) as (keyof AppleHealthDailyBiometrics)[]).forEach((k) => {
        const val = today[k];
        if (val !== null && val !== undefined && val !== 0) (merged as any)[k] = val;
      });
      byDate.set(today.date, merged);
    }

    // Oldest -> newest. Tiles compare with the last 8 days; the trend uses all of them.
    const history = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const days = history.slice(-8);
    if (days.length === 0) return null;

    const sleepDays = days.filter((d) => typeof d.sleep_minutes === 'number' && d.sleep_minutes > 0);
    // HRV follows one source (Garmin RMSSD or Apple SDNN): the two don't mix in a series.
    const hrvSource = latestHrvSource(days);
    const hrvOn = (d: AppleHealthDailyBiometrics) => (hrvSource ? hrvIn(d, hrvSource) : null);
    const hrvDays = days.filter((d) => hrvOn(d) !== null);
    const rhrDays = days.filter((d) => typeof d.resting_hr === 'number' && d.resting_hr > 0);

    const latestSleep = sleepDays.length > 0 ? sleepDays[sleepDays.length - 1].sleep_minutes! : null;
    const latestHrv = hrvDays.length > 0 ? hrvOn(hrvDays[hrvDays.length - 1]) : null;
    const latestRhr = rhrDays.length > 0 ? rhrDays[rhrDays.length - 1].resting_hr! : null;
    if (!latestSleep && !latestHrv && !latestRhr) return null;

    const effectiveToday: AppleHealthDailyBiometrics = {
      ...(today || days[days.length - 1]),
      sleep_minutes: latestSleep ?? undefined,
      hrv_sdnn: hrvSource === 'apple' ? latestHrv ?? undefined : undefined,
      hrv_rmssd: hrvSource === 'garmin' ? latestHrv ?? undefined : undefined,
      resting_hr: latestRhr ?? undefined,
    };
    const strain = computeCardiovascularStrain(effectiveToday, days, history);

    const avgSleep = avg(sleepDays.slice(0, -1).map((d) => d.sleep_minutes!));
    const sleepDelta = latestSleep !== null && avgSleep !== null ? Math.round(latestSleep - avgSleep) : null;
    const avgHrv = avg(hrvDays.slice(0, -1).map((d) => hrvOn(d)!));
    const hrvDelta = latestHrv !== null && avgHrv !== null ? Math.round(latestHrv - avgHrv) : null;
    const avgRhr = avg(rhrDays.slice(0, -1).map((d) => d.resting_hr!));
    const rhrDelta = latestRhr !== null && avgRhr !== null ? Math.round(latestRhr - avgRhr) : null;

    // Same thresholds as the old Home tiles: a change this size or more counts.
    const tone = (delta: number | null, min: number, higherIsBetter: boolean): Tone =>
      delta === null ? null : Math.abs(delta) < min ? 'good' : (delta > 0) === higherIsBetter ? 'good' : 'warn';

    // The readiness score as Progress computes it: today's server row and the 7 most recent
    // rows (Progress asks /recent?limit=7; the history is the same query with a larger limit).
    const recent7 = [...recent].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7);
    const score = computeReadinessScore({ biometrics: today, recentBiometrics: recent7, niggles, activities });

    return {
      score,
      band: readinessBand(score),
      level: strain.strainLevel,
      trend: strain.trend,
      history,
      hrvSource,
      sleep: { value: latestSleep, tone: tone(sleepDelta, 15, true), nap: napLabel(days, sleepDays[sleepDays.length - 1]?.date ?? null) },
      hrv: { value: latestHrv, tone: tone(hrvDelta, 3, true) },
      rhr: { value: latestRhr, tone: tone(rhrDelta, 2, false) },
    };
  }, [today, recent, niggles, activities]);

  // No health data: the section stays out of the way rather than nagging.
  if (!view) return null;

  const isLow = view.level === 'elevated' || view.level === 'high';
  const why = view.level === 'none' ? null : trendReason(view.trend, t);
  const open = (metric: RecoveryMetricKey) => {
    Haptics.selectionAsync();
    setOpenMetric(metric);
  };

  return (
    <View className="gap-y-3">
      <View className="flex-row items-baseline justify-between pt-1">
        <Text className="text-xl font-extrabold text-theme-text">{t('home.recoverySection')}</Text>
        <GarminAttribution label={garminHealthLabel([today, ...recent])} />
      </View>

      <View className="flex-row gap-3">
        <Tile
          label={t('home.recoverySection')}
          dot={view.band.color}
          onPress={onOpenReadiness ? () => { Haptics.selectionAsync(); onOpenReadiness(); } : undefined}
          accessibilityLabel={t('home.recoveryScoreA11y', { score: view.score })}
        >
          <ScoreRing score={view.score} color={view.band.color} track={theme.border} textColor={theme.text} />
        </Tile>
        <Tile
          label={t('home.metricSleep')}
          dot={view.sleep.tone ? DOT_COLOR[view.sleep.tone] : null}
          onPress={view.sleep.value !== null ? () => open('sleep') : undefined}
        >
          <View className="flex-row items-center gap-2.5">
            <Ionicons name="bed" size={28} color={theme.tint} />
            {view.sleep.value !== null ? (
              <Text className="text-theme-text font-extrabold" style={{ fontSize: 30, lineHeight: 36 }}>
                {Math.floor(Math.round(view.sleep.value) / 60)}
                <Text style={{ fontSize: 17 }}>h </Text>
                {String(Math.round(view.sleep.value) % 60).padStart(2, '0')}
                <Text style={{ fontSize: 17 }}>m</Text>
              </Text>
            ) : (
              <Empty />
            )}
          </View>
          {view.sleep.nap ? (
            // Under the hours; a longer word (German) takes the space below the icon.
            <View className="flex-row">
              <View style={{ width: 38, flexShrink: 1 }} />
              <Text
                className="text-sm text-theme-muted"
                style={{ flexShrink: 0, maxWidth: '100%' }}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {t('home.sleepNap', { time: view.sleep.nap })}
              </Text>
            </View>
          ) : null}
        </Tile>
      </View>

      <View className="flex-row gap-3">
        <Tile
          label={t('home.metricHrv')}
          dot={view.hrv.tone ? DOT_COLOR[view.hrv.tone] : null}
          onPress={view.hrv.value !== null ? () => open('hrv') : undefined}
          accessibilityLabel={view.hrv.value !== null ? `${t('home.metricHrv')} ${Math.round(view.hrv.value)} ms` : undefined}
        >
          <View className="flex-row items-center gap-3">
            <Ionicons name="pulse" size={30} color={theme.tint} />
            {view.hrv.value !== null ? <BigNumber value={Math.round(view.hrv.value)} /> : <Empty />}
          </View>
        </Tile>
        <Tile
          label={t('home.metricRestingHr')}
          dot={view.rhr.tone ? DOT_COLOR[view.rhr.tone] : null}
          onPress={view.rhr.value !== null ? () => open('rhr') : undefined}
          accessibilityLabel={view.rhr.value !== null ? `${t('home.metricRestingHr')} ${Math.round(view.rhr.value)} bpm` : undefined}
        >
          <View className="flex-row items-center gap-3">
            <Ionicons name="heart" size={28} color="#F43F5E" />
            {view.rhr.value !== null ? <BigNumber value={Math.round(view.rhr.value)} /> : <Empty />}
          </View>
        </Tile>
      </View>

      {isLow && !isRestDay ? (
        <TouchableOpacity
          onPress={onAskAdjust}
          activeOpacity={0.8}
          accessibilityRole="button"
          className="flex-row items-center gap-3 px-4 py-3 rounded-card bg-theme-accent/15"
        >
          <Ionicons name="chatbubble-ellipses-outline" size={18} color={theme.tint} />
          <View className="flex-1">
            <Text className="text-sm font-bold text-theme-accent">{t('home.askAdjust')}</Text>
            {why ? <Text className="text-xs text-theme-muted mt-0.5">{why}</Text> : null}
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.tint} />
        </TouchableOpacity>
      ) : null}

      <RecoveryMetricSheet
        metric={openMetric}
        onClose={() => setOpenMetric(null)}
        days={view.history}
        hrvSource={view.hrvSource}
        onAskCoach={onAskCoach}
      />
    </View>
  );
}

function Tile({
  label,
  dot,
  onPress,
  accessibilityLabel,
  children,
}: {
  label: string;
  dot: string | null;
  onPress?: () => void;
  accessibilityLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={!onPress}
      activeOpacity={0.8}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      className="flex-1 bg-theme-card border border-theme-border rounded-card px-4 pt-3 pb-3.5"
      style={{ minHeight: 112 }}
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-bold text-theme-text" numberOfLines={1}>
          {label}
        </Text>
        {dot ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dot }} /> : null}
      </View>
      <View className="flex-1 justify-center mt-1.5">{children}</View>
    </TouchableOpacity>
  );
}

function BigNumber({ value }: { value: number }) {
  return (
    <Text className="text-theme-text font-extrabold" style={{ fontSize: 34, lineHeight: 40, fontVariant: ['tabular-nums'] }}>
      {value}
    </Text>
  );
}

function Empty() {
  return <Text className="text-2xl font-extrabold text-theme-muted">–</Text>;
}

/** The readiness score in a ring that fills to the score, in its band's colour. */
function ScoreRing({ score, color, track, textColor }: { score: number; color: string; track: string; textColor: string }) {
  const size = 64;
  const stroke = 7;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * circumference;
  return (
    <View className="self-center items-center justify-center" style={{ width: size, height: size }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
        />
      </Svg>
      <Text className="font-extrabold" style={{ fontSize: 24, lineHeight: 28, color: textColor, fontVariant: ['tabular-nums'] }}>
        {score}
      </Text>
    </View>
  );
}
