import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Rect } from 'react-native-svg';
import { useLanguage } from '../../context/LanguageContext';
import { getFatigueColor } from '../../domain/bodyMapLogic';
import { fatigueBand } from '../../domain/bodyPartStatus';

/** The colour stops of getFatigueColor, so the bar shows exactly the colours the map uses. */
const STOPS = [0, 25, 45, 65, 80, 100];
const BAR_HEIGHT = 10;
const MARKER = 18;

/** Green → red training fatigue bar with a marker at `pct` (ROO-31). */
export function FatigueScale({ pct }: { pct: number }) {
  const { t } = useLanguage();
  const value = Math.max(0, Math.min(100, Math.round(pct)));
  const band = fatigueBand(value);
  const color = getFatigueColor(value);
  const bandLabel = t(`bodyPartSheet.fatigue_${band}`);

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('bodyPartSheet.trainingFatigue')}
      accessibilityValue={{ min: 0, max: 100, now: value, text: `${bandLabel}, ${value}%` }}
    >
      <View className="flex-row items-baseline justify-between mb-2">
        <Text className="text-base font-extrabold" style={{ color }}>
          {bandLabel}
        </Text>
        <Text className="text-base font-bold font-rajdhani text-theme-text tabular-nums">{value}%</Text>
      </View>

      <View style={{ height: MARKER, justifyContent: 'center' }}>
        <Svg width="100%" height={BAR_HEIGHT} viewBox={`0 0 100 ${BAR_HEIGHT}`} preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="fatigueScale" x1="0" y1="0" x2="1" y2="0">
              {STOPS.map((s) => (
                <Stop key={s} offset={s / 100} stopColor={getFatigueColor(s)} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={100} height={BAR_HEIGHT} rx={BAR_HEIGHT / 2} fill="url(#fatigueScale)" />
        </Svg>
        {/* Marker: a ring in the colour of this point on the bar */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: `${value}%`,
            width: MARKER,
            height: MARKER,
            marginLeft: -MARKER / 2,
            borderRadius: MARKER / 2,
            backgroundColor: color,
            borderWidth: 3,
            borderColor: '#FFFFFF',
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 3,
            shadowOffset: { width: 0, height: 1 },
            elevation: 3,
          }}
        />
      </View>

      <View className="flex-row justify-between mt-1.5">
        <Text className="text-[11px] font-semibold text-theme-muted">{t('bodyPartSheet.fatigue_fresh')}</Text>
        <Text className="text-[11px] font-semibold text-theme-muted">{t('bodyPartSheet.fatigue_veryHigh')}</Text>
      </View>
    </View>
  );
}
