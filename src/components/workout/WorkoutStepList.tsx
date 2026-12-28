import React, { useContext } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { zoneColor } from '@/constants/zoneColors';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { gearIn } from '../../domain/swimTerms';
import type { WorkoutStep } from '../../types/plan';
import { amountText, isRestStep, targetText, ZoneRanges } from '../../utils/stepText';
import { drawnZone, isExerciseSport, PowerZone, stepZone } from '../../utils/workoutChart';
import { groupSteps } from '../../utils/workoutOverview';
import { ExerciseInfoContext } from './ExerciseInfoSheet';

interface WorkoutStepListProps {
  steps: WorkoutStep[];
  sport?: string;
  ranges?: ZoneRanges;
  powerZones?: PowerZone[] | null;
}

/** A small label: "Pull buoy", "Rest 15 s". */
export function StepTag({ label, icon }: { label: string; icon?: keyof typeof Ionicons.glyphMap }) {
  const theme = useTheme();
  return (
    <View className="flex-row items-center gap-1 px-2.5 py-1 rounded-full bg-theme-accent/10">
      {icon ? <Ionicons name={icon} size={13} color={theme.tint} /> : null}
      <Text className="text-sm font-semibold text-theme-text">{label}</Text>
    </View>
  );
}

function InfoButton({ name }: { name?: string }) {
  const theme = useTheme();
  const showExerciseInfo = useContext(ExerciseInfoContext);
  const { t } = useLanguage();
  if (!showExerciseInfo || !name || name.trim().length <= 2) return null;
  return (
    <TouchableOpacity
      onPress={() => showExerciseInfo(name.trim())}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={t('exercise.infoA11y', { name })}
      className="w-9 h-9 rounded-full bg-theme-accent/10 items-center justify-center"
    >
      <Ionicons name="information-circle-outline" size={20} color={theme.tint} />
    </TouchableOpacity>
  );
}

/**
 * The steps as they read mid-session, in large type: warm-up, main set and cool-down under
 * headings in the chart's colours, each repeat in one box with its rest as a small label.
 * A swim leads with the distance ("8 × 100 m"), the way swimmers write a set.
 */
export function WorkoutStepList({ steps, sport, ranges, powerZones }: WorkoutStepListProps) {
  const { t } = useLanguage();
  const exercises = isExerciseSport(sport);
  const swim = String(sport || '').toUpperCase() === 'SWIM';

  /** The target, with a dot in its zone's colour. */
  const target = (step: WorkoutStep) => {
    const text = targetText(step, t, ranges);
    if (!text) return null;
    const zone = exercises ? null : stepZone(step, powerZones);
    return (
      <View className="flex-row items-center gap-1.5 mt-0.5">
        {zone ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: zoneColor(zone) }} /> : null}
        <Text style={{ fontVariant: ['tabular-nums'] }} className="shrink text-base font-semibold text-theme-text">
          {text}
        </Text>
      </View>
    );
  };

  /** One thing to do. `times` puts "8 ×" before its amount. */
  const work = (step: WorkoutStep, options: { times?: number; big?: boolean } = {}) => {
    const name = step.exerciseName?.trim() || '';
    const amount = amountText(step, exercises, t);
    const set = options.times ? (amount ? `${options.times} × ${amount}` : t('stepRead.rounds', { count: options.times })) : amount;
    const title = swim ? set || name : name || set;
    const second = title === set ? name : set;
    return (
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text className={`${options.big ? 'text-xl' : 'text-lg'} font-bold text-theme-text`}>
            {title || t(`stepRead.type_${step.type}`)}
          </Text>
          {second ? <Text className="text-base font-semibold text-theme-muted mt-0.5">{second}</Text> : null}
          {target(step)}
        </View>
        <InfoButton name={name} />
      </View>
    );
  };

  const restLabel = (step: WorkoutStep) => [t(`stepRead.type_${step.type}`), amountText(step, exercises, t)].filter(Boolean).join(' ');

  const tags = (list: WorkoutStep[], rests: WorkoutStep[]) => {
    const gear = swim ? gearIn(list.map((s) => s.exerciseName || '').join('\n')) : [];
    if (gear.length === 0 && rests.length === 0) return null;
    return (
      <View className="flex-row flex-wrap gap-2 mt-2.5">
        {gear.map((g) => (
          <StepTag key={g} label={t(`workoutDetail.gear_${g}`)} />
        ))}
        {rests.map((r, i) => (
          <StepTag key={`rest-${i}`} label={restLabel(r)} icon="pause" />
        ))}
      </View>
    );
  };

  const box = (step: WorkoutStep) => {
    const children = Array.isArray(step.steps) ? step.steps.filter(Boolean) : [];
    if (children.length === 0) {
      // A rest between two sets is a label, not a row of its own size.
      if (isRestStep(step)) return <View className="flex-row">{tags([], [step])}</View>;
      return (
        <>
          {work(step, { big: true })}
          {tags([step], [])}
        </>
      );
    }
    const rounds = Math.max(1, Math.round(Number(step.iterations) || 1));
    const parts = children.filter((s) => !isRestStep(s));
    const rests = children.filter(isRestStep);
    if (parts.length === 1 && rests.length <= 1) {
      return (
        <>
          {work(parts[0], { times: rounds, big: true })}
          {tags(parts, rests)}
        </>
      );
    }
    // "4 × 50 m" over its parts, when every part is a distance; otherwise "4 rounds".
    const metres = parts.map((s) => (s.condition_type === 'distance' ? Number(s.condition_value) || 0 : 0));
    const total = swim && metres.length > 0 && metres.every((m) => m > 0) ? metres.reduce((a, b) => a + b, 0) : 0;
    const lastIsRest = rests.length === 1 && children[children.length - 1] === rests[0];
    return (
      <>
        <Text className="text-xl font-bold text-theme-text">
          {total ? `${rounds} × ${t('stepRead.metres', { count: total })}` : t('stepRead.rounds', { count: rounds })}
        </Text>
        <View className="mt-2.5 pt-2.5 border-t border-theme-border gap-y-3">
          {/* One rest at the end goes under the box; rests between parts stay where they fall. */}
          {children.map((sub, i) =>
            isRestStep(sub) ? (
              lastIsRest ? null : (
                <View key={sub.id || i} className="flex-row">
                  <StepTag label={restLabel(sub)} icon="pause" />
                </View>
              )
            ) : (
              <View key={sub.id || i}>{work(sub)}</View>
            )
          )}
        </View>
        {tags(parts, lastIsRest ? rests : [])}
      </>
    );
  };

  return (
    <View>
      {groupSteps(steps, powerZones).map((section) => (
        <View key={section.kind} className="mb-3">
          <View className="flex-row items-center gap-2 mb-2">
            {exercises ? null : (
              <View style={{ width: 11, height: 11, borderRadius: 3, backgroundColor: zoneColor(section.zone) }} />
            )}
            <Text accessibilityRole="header" className="text-base font-extrabold text-theme-text">
              {t(section.kind === 'main' ? 'workoutDetail.mainSet' : `stepRead.type_${section.kind}`)}
            </Text>
          </View>
          {section.steps.map((step, i) =>
            isRestStep(step) && !step.steps?.length ? (
              <View key={step.id || i} className="mb-2 -mt-1 pl-1">
                {box(step)}
              </View>
            ) : (
              <View key={step.id || i} className="flex-row mb-2 rounded-2xl overflow-hidden bg-theme-inset">
                {exercises ? null : <View style={{ width: 5, backgroundColor: zoneColor(drawnZone(step, powerZones)) }} />}
                <View className="flex-1 px-4 py-3.5">{box(step)}</View>
              </View>
            )
          )}
        </View>
      ))}
    </View>
  );
}
