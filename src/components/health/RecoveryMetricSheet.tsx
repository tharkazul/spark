import React, { useEffect, useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { BottomSheetModal } from '../ui/BottomSheetModal';
import { Button } from '../ui/Button';
import { Sparkline } from '../common/Sparkline';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { track } from '../../services/analytics';
import { assessRecoveryTrend } from '../../services/appleHealthService';
import type { AppleHealthDailyBiometrics, HrvSource } from '../../services/appleHealthService';
import { RecoveryMetricKey, napLabel, summarizeRecoveryMetric } from '../../utils/recoveryMetric';

interface RecoveryMetricSheetProps {
  /** The metric to explain, or null when the sheet is closed. */
  metric: RecoveryMetricKey | null;
  onClose: () => void;
  /** Merged biometrics, oldest to newest (mergeBiometrics), up to 30 days. */
  days: AppleHealthDailyBiometrics[];
  hrvSource: HrvSource | null;
  /** Sends a question about this metric to the coach; the button is hidden without it. */
  onAskCoach?: (question: string) => void;
}

const GOOD = '#10B981';
const WARN = '#F59E0B';

const ICON: Record<RecoveryMetricKey, keyof typeof Ionicons.glyphMap> = {
  hrv: 'pulse',
  rhr: 'heart-outline',
  sleep: 'moon-outline',
};

const formatSleep = (minutes: number) => {
  const t = Math.round(minutes); // whole first: 7h 60m is 8h 00m
  return `${Math.floor(t / 60)}h ${String(t % 60).padStart(2, '0')}m`;
};

/**
 * What a recovery number means, opened by tapping a tile on Home or Progress: today's value
 * against the athlete's normal, the last 30 days, and in plain words what it is.
 */
export function RecoveryMetricSheet({ metric, onClose, days, hrvSource, onAskCoach }: RecoveryMetricSheetProps) {
  const { t, language } = useLanguage();
  const theme = useTheme();

  useEffect(() => {
    if (metric) track('recovery_metric_opened', { metric });
  }, [metric]);

  const s = useMemo(() => (metric ? summarizeRecoveryMetric(days, metric, hrvSource) : null), [days, metric, hrvSource]);
  // The week against the athlete's longer normal: the same trend, and the same sentence, as the
  // recovery card's headline ("Your HRV this week is 13% below your normal").
  const trend = useMemo(() => (days.length ? assessRecoveryTrend(days[days.length - 1], days) : null), [days]);
  if (!metric || !s) return null;

  const nap = metric === 'sleep' ? napLabel(days, s.latestDate) : null;
  const unit = metric === 'hrv' ? 'ms' : metric === 'rhr' ? 'bpm' : '';
  const fmt = (v: number | null) => (v === null ? '–' : metric === 'sleep' ? formatSleep(v) : `${Math.round(v)} ${unit}`);
  const shortDate = (iso: string) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(language || 'en', { day: 'numeric', month: 'short' });

  // Up is good for HRV and sleep, down is good for resting heart rate.
  const good =
    s.verdict === 'normal' ? null : metric === 'rhr' ? s.verdict === 'below' : s.verdict === 'above';
  const verdictColor = good === null ? theme.textSecondary : good ? GOOD : WARN;
  const deltaText =
    s.delta === null
      ? null
      : metric === 'sleep'
        ? `${s.delta >= 0 ? '+' : '−'}${Math.abs(Math.round(s.delta))}m`
        : `${s.delta >= 0 ? '+' : '−'}${Math.abs(Math.round(s.delta))} ${unit}`;

  // The tile's band around the normal, so the big chart reads like the small one.
  const band =
    s.normal === null
      ? { upper: null, lower: null, upperColor: GOOD, lowerColor: '#F43F5E' }
      : metric === 'hrv'
        ? { upper: Math.round(s.normal * 1.1), lower: Math.round(s.normal * 0.88), upperColor: GOOD, lowerColor: '#F43F5E' }
        : metric === 'rhr'
          ? { upper: Math.round(s.normal + 3), lower: Math.round(s.normal - 2), upperColor: '#F43F5E', lowerColor: GOOD }
          : { upper: 8, lower: 6.5, upperColor: GOOD, lowerColor: '#F43F5E' };
  const scale = metric === 'sleep' ? 1 / 60 : 1;
  const chartPoints = s.points.map((p) => ({ val: p.val * scale, date: p.date }));

  // The sentence says "above" or "below" itself, so it gets the size of the difference without a sign.
  const amount =
    s.delta === null
      ? ''
      : metric === 'sleep'
        ? Math.abs(s.delta) >= 60
          ? formatSleep(Math.abs(s.delta))
          : `${Math.abs(Math.round(s.delta))} min`
        : `${Math.abs(Math.round(s.delta))} ${unit}`;
  let weekLine: string | null = null;
  if (trend) {
    if (metric === 'hrv' && trend.reasons.includes('hrvDrop')) {
      weekLine = t('home.recoveryWhyHrvDrop', { pct: Math.round(Math.abs(trend.hrvWeekChange ?? 0) * 100) });
    } else if (metric === 'hrv' && trend.reasons.includes('hrvSwings')) {
      weekLine = t('home.recoveryWhyHrvSwings');
    } else if (metric === 'rhr' && trend.reasons.includes('rhrRise')) {
      weekLine = t('home.recoveryWhyRhrRise', { delta: Math.round(trend.rhrWeekDelta ?? 0) });
    } else if (metric === 'sleep' && trend.reasons.includes('sleepDebt')) {
      weekLine = t('home.recoveryWhySleepDebt', { short: formatSleep(Math.round((trend.sleepDebtMin ?? 0) / 5) * 5) });
    }
  }
  // "Nothing to worry about" only when today and the week both look normal.
  const meaning = s.verdict
    ? `${t(`recoveryDetail.${metric}_${s.verdict}`, { delta: amount })}${s.verdict === 'normal' && !weekLine ? ` ${t('recoveryDetail.allGood')}` : ''}`
    : t('recoveryDetail.notEnoughData');

  const source = hrvSource === 'apple' ? t('recoveryDetail.sourceApple') : t('recoveryDetail.sourceGarmin');

  return (
    <BottomSheetModal
      visible
      onClose={onClose}
      showHandle
      header={
        <View className="flex-row items-center gap-3 pb-3 mb-3 border-b border-theme-border/40">
          <View className="w-10 h-10 rounded-full bg-theme-accent/15 items-center justify-center">
            <Ionicons name={ICON[metric]} size={19} color={theme.tint} />
          </View>
          <View className="flex-1">
            <Text className="text-lg font-extrabold text-theme-text">{t(`recoveryDetail.title_${metric}`)}</Text>
            <Text className="text-[13px] text-theme-muted font-medium" numberOfLines={1}>
              {metric === 'sleep' ? t('recoveryDetail.sourceSleep') : source}
            </Text>
          </View>
        </View>
      }
    >
      <View className="pb-4">
        <ScrollView showsVerticalScrollIndicator={false} className="max-h-[520px]">
          {/* Today against the normal */}
          <View className="flex-row items-end justify-between">
            <View>
              <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted">
                {s.latestDate ? shortDate(s.latestDate) : ''}
              </Text>
              <Text style={{ fontVariant: ['tabular-nums'] }} className="text-4xl font-bold font-rajdhani text-theme-text mt-0.5">
                {fmt(s.latest)}
              </Text>
              {nap ? <Text className="text-sm text-theme-muted">{t('home.sleepNap', { time: nap })}</Text> : null}
            </View>
            {deltaText ? (
              <View className="items-end pb-1.5">
                <Text style={{ color: verdictColor, fontVariant: ['tabular-nums'] }} className="text-base font-bold">
                  {deltaText}
                </Text>
                <Text className="text-xs text-theme-muted">{t('recoveryDetail.vsNormal')}</Text>
              </View>
            ) : null}
          </View>
          <View className="flex-row gap-2.5 mt-2">
            <View style={{ width: 4, borderRadius: 2, backgroundColor: verdictColor }} />
            <Text className="flex-1 text-[15px] leading-[21px] text-theme-text">{meaning}</Text>
          </View>
          {weekLine ? (
            <View className="flex-row gap-2.5 mt-2">
              <View style={{ width: 4, borderRadius: 2, backgroundColor: WARN }} />
              <Text className="flex-1 text-[15px] leading-[21px] text-theme-text">{weekLine}</Text>
            </View>
          ) : null}

          {/* The last weeks */}
          {chartPoints.length >= 2 ? (
            <View className="mt-4 p-3.5 bg-theme-card border border-theme-border rounded-tile">
              <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted mb-2">
                {t('recoveryDetail.chartTitle', { days: chartPoints.length })}
              </Text>
              <Sparkline
                data={chartPoints}
                color={theme.tint}
                height={110}
                fullWidth
                strokeWidth={2.5}
                minRangePadding={metric === 'sleep' ? 0.5 : 2}
                baseline={s.normal !== null ? s.normal * scale : null}
                targetUpper={band.upper}
                targetLower={band.lower}
                targetUpperColor={band.upperColor}
                targetLowerColor={band.lowerColor}
                showEndDot
              />
              <View className="flex-row justify-between mt-1.5">
                <Text className="text-[11px] text-theme-muted">{shortDate(s.points[0].date)}</Text>
                <Text className="text-[11px] text-theme-muted">{shortDate(s.points[s.points.length - 1].date)}</Text>
              </View>
              <View className="flex-row mt-3 pt-3 border-t border-theme-border/60">
                <View className="flex-1">
                  <Text className="text-xs text-theme-muted">{t('recoveryDetail.normal')}</Text>
                  <Text className="text-[15px] font-bold text-theme-text mt-0.5">{fmt(s.normal)}</Text>
                </View>
                <View className="flex-1">
                  <Text className="text-xs text-theme-muted">{t('recoveryDetail.longAvg', { days: chartPoints.length })}</Text>
                  <Text className="text-[15px] font-bold text-theme-text mt-0.5">{fmt(s.longAvg)}</Text>
                </View>
              </View>
            </View>
          ) : null}

          {/* What it is */}
          <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted mt-5">
            {t('recoveryDetail.whatTitle')}
          </Text>
          <Text className="text-[15px] leading-[21px] text-theme-text mt-1">{t(`recoveryDetail.what_${metric}`)}</Text>
          <Text className="text-[15px] leading-[21px] text-theme-muted mt-2">{t(`recoveryDetail.tip_${metric}`)}</Text>
        </ScrollView>

        <View className="pt-3 border-t border-theme-border/40 mt-4 gap-2">
          {onAskCoach ? (
            <Button
              label={t('recoveryDetail.askCoach')}
              variant="secondary"
              leftIcon={<Ionicons name="chatbubble-ellipses-outline" size={16} color={theme.tint} />}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onAskCoach(t(`recoveryDetail.ask_${metric}`));
                onClose();
              }}
            />
          ) : null}
          <Button
            label={t('common.gotIt')}
            variant="primary"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onClose();
            }}
          />
        </View>
      </View>
    </BottomSheetModal>
  );
}
