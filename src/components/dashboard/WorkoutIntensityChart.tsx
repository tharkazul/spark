import React, { useMemo, useState } from 'react';
import { GestureResponderEvent, Pressable, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Line, Rect } from 'react-native-svg';

import { zoneColor } from '@/constants/zoneColors';
import { useLanguage } from '@/context/LanguageContext';
import { useAthleteZones } from '@/hooks/useAthleteZones';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { WorkoutStep } from '../../types/plan';
import { summarizeSteps } from '../../utils/stepSummary';
import {
  axisMinutes,
  blockIndexAt,
  buildChartBlocks,
  ChartBlock,
  countExercises,
  isExerciseSport,
  needsOwnZones,
  ZONE_HEIGHT,
} from '../../utils/workoutChart';
import { amountText, targetText, ZoneRanges } from '../../utils/stepText';
import { needsZones, ownRanges } from '../../utils/workoutOverview';

const LARGE_HEIGHT = 130;
/** On the workout page the chart stays in view over the steps, so it takes less room. */
const PINNED_HEIGHT = 92;
const SMALL_HEIGHT = 36;
const ZONE_LABEL_WIDTH = 24;
const AXIS_HEIGHT = 18;

interface WorkoutIntensityChartProps {
  steps?: WorkoutStep[];
  /** The workout's sport, to turn distance steps into time. */
  sport?: string;
  /**
   * `large`: zone lines, minutes and tapping a block. `pinned`: the same, lower, with the
   * details only once a block is tapped. `small`: only the shape.
   */
  size?: 'small' | 'large' | 'pinned';
}

/**
 * The workout's shape at a glance: each step a block as wide as it takes and as high as it is
 * hard, in the colour of its zone. A step without a target is drawn in the zone its kind of step
 * usually has, and its details say so. Strength and mobility get one equal block per exercise.
 */
export function WorkoutIntensityChart({ steps, sport, size = 'small' }: WorkoutIntensityChartProps) {
  const { t } = useLanguage();
  const grey = useColorScheme() === 'dark' ? '#64748B' : '#94A3B8';
  const [width, setWidth] = useState(0);
  // Kept with the steps it was tapped in, so an edit clears it.
  const [tapped, setTapped] = useState<{ steps: WorkoutStep[]; index: number } | null>(null);
  // The small shape only needs them to place an exact target; a tapped block also shows the range.
  const wantsZones = useMemo(() => (size === 'small' ? needsOwnZones(steps) : needsZones(steps)), [steps, size]);
  const zones = useAthleteZones(sport, wantsZones);
  const blocks = useMemo(() => buildChartBlocks(steps, sport, zones), [steps, sport, zones]);

  if (!Array.isArray(steps) || blocks.length === 0) return null;

  const summary = summarizeSteps(steps as any, sport, t);

  if (isExerciseSport(sport)) {
    const count = countExercises(steps);
    if (count === 0) return null;
    return (
      <View accessible accessibilityLabel={summary || undefined}>
        <View className="flex-row" style={{ gap: 3 }}>
          {Array.from({ length: count }, (_, i) => (
            <View key={i} className="flex-1" style={{ height: 10, borderRadius: 3, backgroundColor: grey }} />
          ))}
        </View>
        <Text className="text-xs text-theme-muted mt-1.5">
          {count === 1 ? t('workoutChart.exerciseOne') : t('workoutChart.exercises', { count })}
        </Text>
      </View>
    );
  }

  const large = size !== 'small';
  const last = blocks[blocks.length - 1];
  const total = last.start + last.seconds;
  const height = size === 'large' ? LARGE_HEIGHT : large ? PINNED_HEIGHT : SMALL_HEIGHT;
  const left = large ? ZONE_LABEL_WIDTH : 0;
  const plot = Math.max(0, width - left);
  const x = (seconds: number) => left + (seconds / total) * plot;
  const selected = large && tapped?.steps === steps ? tapped.index : null;

  const onPress = (e: GestureResponderEvent) => {
    if (plot <= 0) return;
    const index = blockIndexAt(blocks, ((e.nativeEvent.locationX - left) / plot) * total);
    Haptics.selectionAsync();
    setTapped(index === selected ? null : { steps, index });
  };

  const chart = (
    <View pointerEvents="none" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height }}>
      {width > 0 ? (
        <Svg width={width} height={height}>
          {large
            ? [0, ...Object.values(ZONE_HEIGHT)].map((h) => {
                const y = Math.min(height - 0.5, Math.max(0.5, height - h * height));
                return <Line key={h} x1={left} x2={width} y1={y} y2={y} stroke={grey} strokeOpacity={0.25} strokeWidth={1} />;
              })
            : null}
          {blocks.map((b, i) => {
            const w = (b.seconds / total) * plot;
            const gap = Math.min(large ? 2 : 1.5, w * 0.25);
            const h = b.height * height;
            return (
              <Rect
                key={i}
                x={x(b.start)}
                y={height - h}
                width={Math.max(0.75, w - gap)}
                height={h}
                rx={Math.min(large ? 4 : 2, w / 4)}
                fill={zoneColor(b.zone)}
                opacity={selected !== null && selected !== i ? 0.35 : 1}
              />
            );
          })}
        </Svg>
      ) : null}
      {left > 0
        ? Object.entries(ZONE_HEIGHT).map(([zone, h]) => (
            <Text
              key={zone}
              allowFontScaling={false}
              className="text-xs text-theme-muted"
              style={{ position: 'absolute', left: 0, top: height - h * height - (zone === '5' ? 3 : 7) }}
            >
              Z{zone}
            </Text>
          ))
        : null}
    </View>
  );

  if (!large) {
    return (
      <View accessible accessibilityRole="image" accessibilityLabel={summary || undefined}>
        {chart}
      </View>
    );
  }

  return (
    <View>
      {/* One element for a screen reader: the steps themselves are listed below the chart. */}
      <Pressable onPress={onPress} accessibilityRole="image" accessibilityLabel={summary || undefined}>
        {chart}
        <View pointerEvents="none" style={{ height: AXIS_HEIGHT }}>
          {width > 0
            ? axisMinutes(total).map((m) => (
                <Text
                  key={m}
                  allowFontScaling={false}
                  className="text-xs text-theme-muted"
                  style={{
                    position: 'absolute',
                    top: 3,
                    width: 32,
                    fontVariant: ['tabular-nums'],
                    // The first sits at the start of the axis, the others under their minute.
                    ...(m === 0
                      ? { left, textAlign: 'left' as const }
                      : { left: Math.min(width - 32, x(m * 60) - 16), textAlign: x(m * 60) > width - 16 ? ('right' as const) : ('center' as const) }),
                  }}
                >
                  {m}
                </Text>
              ))
            : null}
        </View>
      </Pressable>
      {selected !== null || size === 'large' ? (
        <View accessibilityLiveRegion="polite" className="bg-theme-inset rounded-inset px-3 py-2.5 mt-2">
          {selected !== null ? (
            <BlockDetail block={blocks[selected]} ranges={ownRanges(zones)} />
          ) : (
            <Text className="text-sm text-theme-muted">{t('workoutChart.tapHint')}</Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** "Interval 2/4 · 4 min · Z5 · 167–185 bpm", in the words of the step list. */
function BlockDetail({ block, ranges }: { block: ChartBlock; ranges: ZoneRanges }) {
  const { t } = useLanguage();
  const { step, round, zone, estimated } = block;
  const name = step.exerciseName?.trim() || t(`stepRead.type_${step.type}`);
  const target = targetText(step, t, ranges);
  const exact = step.target_type === 'power.exact' || step.target_type === 'pace.exact';
  const rest = [
    amountText(step, false, t),
    target || t('workoutChart.noTarget'),
    // "≈ Z3" when the zone is only the usual one; an exact power or pace says which zone it falls in.
    estimated ? (step.type === 'rest' ? '' : `≈ Z${zone}`) : exact && !target.startsWith(`Z${zone} `) ? `Z${zone}` : '',
  ].filter(Boolean);
  return (
    <Text className="text-sm text-theme-text">
      <Text className="font-bold">{round ? `${name} ${round.n}/${round.of}` : name}</Text>
      {` · ${rest.join(' · ')}`}
    </Text>
  );
}
