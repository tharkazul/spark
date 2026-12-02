import React from 'react';
import { View } from 'react-native';
import { estimateStepSeconds } from '../../utils/stepSummary';

export const STEP_COLORS: Record<string, string> = {
  warmup: '#10B981', // emerald green
  interval: '#3B82F6', // blue
  recovery: '#F97316', // orange
  rest: '#F97316',
  cooldown: '#8B5CF6', // purple
};

interface WorkoutStructureBarProps {
  steps?: any[];
  /** The workout's sport, to turn distance steps into time. */
  sport?: string;
  className?: string;
}

/**
 * The workout's steps as one bar, each segment as wide as the step takes.
 *
 * Widths used to be the raw step values, whatever their unit, so a 400 m
 * repeat counted as 400, a 90 s rest as 90 and an 8-minute warm-up as 8: the
 * warm-up came out a sliver and the repeats filled the bar. Every step is now
 * converted to seconds first.
 */
export function WorkoutStructureBar({ steps, sport, className }: WorkoutStructureBarProps) {
  if (!Array.isArray(steps) || steps.length === 0) return null;

  // An open step (no value, ended with the lap button) gets a nominal minute so it still shows.
  const secondsOf = (s: any) => estimateStepSeconds(s, sport) || 60;

  // Flatten repeated steps
  const flatSteps: { type: string; secs: number }[] = [];
  steps.forEach((s) => {
    if (s.type === 'repeat' && s.iterations && Array.isArray(s.steps)) {
      const iter = Number(s.iterations) || 1;
      for (let i = 0; i < iter; i++) {
        s.steps.forEach((rs: any) => {
          flatSteps.push({ type: rs.type || 'interval', secs: secondsOf(rs) });
        });
      }
    } else {
      flatSteps.push({ type: s.type || 'interval', secs: secondsOf(s) });
    }
  });

  const total = flatSteps.reduce((acc, curr) => acc + curr.secs, 0) || 1;

  return (
    <View className={`h-2 w-full rounded-full flex-row overflow-hidden bg-theme-inset ${className || 'my-1.5'}`}>
      {flatSteps.map((step, idx) => {
        const pct = Math.max(1.5, (step.secs / total) * 100);
        const col = STEP_COLORS[step.type?.toLowerCase()] || '#3B82F6';
        return (
          <View
            key={`step-seg-${idx}`}
            style={{ width: `${pct}%`, backgroundColor: col }}
            className="h-full"
          />
        );
      })}
    </View>
  );
}
