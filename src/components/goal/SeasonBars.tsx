import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Line, Rect } from 'react-native-svg';

import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { Season, SeasonWeek } from '../../types/season';
import { PHASE_COLORS, phaseLabel } from './seasonFormat';

const LABEL_SPACE = 16;

/** The season as one bar per week with its legend: on the Goal page and at the end of onboarding. */
export function SeasonBars({
  season,
  height = 120,
  onSelectWeek,
}: {
  season: Season;
  height?: number;
  onSelectWeek?: (week: SeasonWeek) => void;
}) {
  const { t } = useLanguage();
  const theme = useTheme();
  const [width, setWidth] = useState(0);

  const weeks = season.weeks;
  const n = weeks.length;
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.volume, w.actualVolume || 0)));
  const gap = n > 30 ? 1.5 : 3;
  const barW = width > 0 ? Math.max(3, (width - gap * (n - 1)) / n) : 0;
  const phases = (['base', 'build', 'peak', 'taper', 'race'] as const).filter((p) => weeks.some((w) => w.phase === p));

  return (
    <View>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: height + LABEL_SPACE }}>
        {width > 0 && (
          <Svg width={width} height={height + LABEL_SPACE}>
            <Line x1={0} y1={height} x2={width} y2={height} stroke={theme.textSecondary} strokeOpacity={0.25} strokeWidth={1} />
            {weeks.map((w, i) => {
              const x = i * (barW + gap);
              const color = PHASE_COLORS[w.phase];
              const h = (w.volume / max) * (height - 10);
              const actualH = w.actualVolume ? (Math.min(w.actualVolume, max) / max) * (height - 10) : 0;
              const planned = (
                <Rect
                  key={`p${i}`}
                  x={x}
                  y={height - h}
                  width={barW}
                  height={Math.max(2, h)}
                  rx={Math.min(3, barW / 2)}
                  fill={color}
                  opacity={w.isPast ? 0.25 : w.isRecovery ? 0.45 : 0.9}
                  onPress={
                    onSelectWeek
                      ? () => {
                          Haptics.selectionAsync();
                          onSelectWeek(w);
                        }
                      : undefined
                  }
                />
              );
              return (
                <React.Fragment key={w.weekStart}>
                  {planned}
                  {(w.isPast || w.isCurrent) && actualH > 0 && (
                    <Rect x={x + barW * 0.2} y={height - actualH} width={barW * 0.6} height={actualH} rx={1} fill={color} />
                  )}
                  {w.isCheckpoint && <Circle cx={x + barW / 2} cy={height - h - 6} r={2.5} fill={theme.text} />}
                  {w.isCurrent && onSelectWeek && (
                    <Rect x={x - 1} y={2} width={barW + 2} height={height - 2} rx={3} fill="none" stroke={theme.tint} strokeWidth={1.5} strokeDasharray="3 2" />
                  )}
                </React.Fragment>
              );
            })}
          </Svg>
        )}
        {width > 0 && (
          <>
            <Text style={{ position: 'absolute', left: 0, top: height + 2 }} className="text-[10px] text-theme-muted">
              {t('goal.weekShort', { n: weeks[0]?.index ?? 1 })}
            </Text>
            <View style={{ position: 'absolute', right: 0, top: height + 2 }} className="flex-row items-center gap-0.5">
              <Ionicons name="flag" size={10} color={PHASE_COLORS.race} />
              <Text className="text-[10px] font-bold" style={{ color: PHASE_COLORS.race }}>
                {t('goal.raceDay')}
              </Text>
            </View>
          </>
        )}
      </View>

      {/* Legend */}
      <View className="flex-row flex-wrap gap-x-3 gap-y-1.5 mt-2">
        {phases.map((p) => (
          <View key={p} className="flex-row items-center gap-1">
            <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: PHASE_COLORS[p] }} />
            <Text className="text-[11px] text-theme-muted">{phaseLabel(t, p)}</Text>
          </View>
        ))}
        <View className="flex-row items-center gap-1">
          <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: PHASE_COLORS.build, opacity: 0.45 }} />
          <Text className="text-[11px] text-theme-muted">{t('goal.recoveryWeek')}</Text>
        </View>
        <View className="flex-row items-center gap-1">
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.text }} />
          <Text className="text-[11px] text-theme-muted">{t('goal.checkpoint')}</Text>
        </View>
      </View>
    </View>
  );
}
