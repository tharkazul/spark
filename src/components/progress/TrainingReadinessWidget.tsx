import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';

import { useHealth } from '../../context/HealthStore';
import { useActivities } from '../../context/ActivityStore';
import { useLanguage } from '../../context/LanguageContext';
import { ActiveNiggle } from './AnatomicalBodyMap';
import { AppleHealthDailyBiometrics } from '../../services/appleHealthService';
import { computeReadinessScore, readinessBand } from '../../utils/readinessScore';
import { GarminAttribution, garminHealthLabel } from '../ui/GarminAttribution';

interface TrainingReadinessWidgetProps {
  biometrics?: AppleHealthDailyBiometrics | null;
  /** The last days' biometrics: Garmin HRV is judged against the athlete's own nights. */
  recentBiometrics?: AppleHealthDailyBiometrics[];
}

export const TrainingReadinessWidget: React.FC<TrainingReadinessWidgetProps> = ({ biometrics, recentBiometrics = [] }) => {
  const { t } = useLanguage();
  const { niggles: storeNiggles } = useHealth();
  const { activities } = useActivities();
  const niggles = storeNiggles as ActiveNiggle[];

  // Readiness score (10 - 100), shared with the Today screen's Recovery ring.
  const score = computeReadinessScore({ biometrics, recentBiometrics, niggles, activities });

  /**
   * The four readiness bands, as a monotonic ramp.
   *
   * This gauge used to run red -> orange -> green -> cyan. Cyan sat past green
   * as the TOP band, and since "green is best" is about the strongest
   * convention in any readiness dial, a reader has no way to tell that cyan
   * outranks it without reading the legend. An ordinal scale needs an ordering
   * you can see: this one stays in one direction, deepening through green, and
   * lets the large numeral and the word ("Prime") carry the top distinction.
   *
   * Moderate also used to be BrandColors.primary. The brand orange means
   * "active / yours / now" everywhere else in the app, so spending it on a
   * middling health state weakens it in both places. It's amber now.
   *
   * The thresholds and colours live in utils/readinessScore (READINESS_BANDS),
   * shared with the Today screen's Recovery ring.
   */
  const BAND_TEXT = {
    prime: { status: t('progress.readinessPrime', 'Prime'), advice: t('progress.peakState', 'Peak state! Ideal for PR attempts') },
    high: { status: t('progress.readinessHigh', 'High'), advice: t('progress.goodReadiness', 'Good readiness for structured workout efforts') },
    moderate: { status: t('progress.readinessModerate', 'Moderate'), advice: t('progress.moderateRecovery', 'Steady Zone 2 aerobic maintenance recommended') },
    low: { status: t('progress.readinessLow', 'Low'), advice: t('progress.timeToSlowDown', 'Time to slow down') },
  } as const;

  const band = readinessBand(score);
  const statusText = BAND_TEXT[band.key].status;
  const adviceText = BAND_TEXT[band.key].advice;
  const activeColor = band.color;

  // SVG Semi-circle gauge geometry
  const width = 240;
  const height = 135;
  const cx = 120;
  const cy = 120;
  const R = 86; // Main arc radius
  const strokeW = 10;

  // Indicator dot coordinates
  const pct = Math.max(0, Math.min(100, score)) / 100;
  const angleRad = Math.PI - pct * Math.PI;
  const dotX = cx + R * Math.cos(angleRad);
  const dotY = cy - R * Math.sin(angleRad);

  return (
    <View className="mb-4 bg-theme-card p-5 rounded-card border border-theme-border">
      {/* Header Row */}
      <View className="flex-row items-center justify-between mb-2">
        <View className="flex-row items-center gap-x-2">
          <View className="w-2.5 h-2.5 rounded-full bg-theme-muted/50 mr-1.5" />
          <Text className="text-xs font-semibold text-theme-muted uppercase tracking-wider">
            {t('progress.trainingReadiness', 'Training Readiness')}
          </Text>
        </View>
        <Text className="text-xs font-semibold text-theme-muted">{t('progress.dailyReadinessScore', 'Daily Readiness Score')}</Text>
      </View>
      <GarminAttribution label={garminHealthLabel([biometrics])} className="-mt-1 mb-2" />

      {/* Main Gauge & Center Content */}
      <View className="items-center justify-center my-2 relative">
        <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
          {/* Segment 1: Low (180deg to 135deg) -> Red */}
          <Path
            d="M 34 120 A 86 86 0 0 1 59.2 59.2"
            fill="none"
            stroke="#EF4444"
            strokeWidth={strokeW}
            strokeLinecap="round"
          />

          {/* Segment 2: Moderate */}
          <Path
            d="M 64.7 53.7 A 86 86 0 0 1 112.5 34.3"
            fill="none"
            stroke="#F59E0B"
            strokeWidth={strokeW}
            strokeLinecap="round"
          />

          {/* Segment 3: High */}
          <Path
            d="M 118 34.1 A 86 86 0 0 1 175.3 53.7"
            fill="none"
            stroke="#10B981"
            strokeWidth={strokeW}
            strokeLinecap="round"
          />

          {/* Segment 4: Prime -- deepest green, top of the ramp */}
          <Path
            d="M 180.8 59.2 A 86 86 0 0 1 206 120"
            fill="none"
            stroke="#059669"
            strokeWidth={strokeW}
            strokeLinecap="round"
          />

          {/* Pin Indicator Dot */}
          <Circle cx={dotX} cy={dotY} r="7" fill="#FFFFFF" />
          <Circle cx={dotX} cy={dotY} r="4" fill={activeColor} />
        </Svg>

        {/* Center Labels */}
        <View className="items-center mt-[-32px] mb-1">
          <Text
            style={{ fontVariant: ['tabular-nums'] }}
            className="text-5xl font-rajdhani font-bold text-theme-text tracking-tight"
          >
            {score}
          </Text>
          <Text className="text-base font-bold text-theme-text mt-1">{statusText}</Text>
          <Text className="text-xs text-theme-muted mt-0.5">{adviceText}</Text>
        </View>
      </View>
    </View>
  );
};
