import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';

import { WhyThisWorkoutSheet } from '../../dashboard/WhyThisWorkoutSheet';
import { UnplannedActivityCard } from '../../dashboard/ActualActivityStrip';
import { MethodChip } from '../../training/MethodChip';
import { TrainingMethodSheet } from '../../training/TrainingMethodSheet';
import { getSportColorKey, getSportGlyph } from '../../ui/SportMedallion';
import { useLanguage } from '../../../context/LanguageContext';
import { BrandColors, SemanticColors, sportColor } from '@/constants/theme';
import { DayAgenda, WorkoutItem } from '../../../types/dashboard';
import type { Activity } from '../../../types/activity';
import type { TrainingMethodKey } from '../../../types/season';
import { isMethodKey } from '../../../utils/trainingMethods';
import { calculateWorkoutDurationMinutes, formatDuration } from '../../../utils/format';
import { heroImageFor } from './heroImages';
import { TodayActionButton } from './TodayControls';
import { groupTodaySessions } from './todaySessions';

interface TodayHeroCardProps {
  today?: DayAgenda;
  hasAnyDevices: boolean;
  syncingWorkoutId?: string | null;
  syncedWorkoutIds?: Record<string, boolean>;
  onSelectWorkout: (workout: WorkoutItem) => void;
  onSelectActivity?: (activity: Activity) => void;
  /** Sends one session to the watch: a brick sends both legs in one go. */
  onSendToDevice: (workouts: WorkoutItem[]) => Promise<boolean | void> | void;
  onAdapt: () => void;
  /** Opens today in the Week view, where every session of the day is listed. */
  onOpenDay: () => void;
}

/**
 * The card is a dark media surface in both themes: art behind white type. These are its
 * own colours, not the theme's, so the art reads the same in light mode.
 */
const SURFACE = '#0B1220';
const SURFACE_RGB = '11, 18, 32';
const BORDER = 'rgba(148, 163, 184, 0.18)';
const MUTED = 'rgba(226, 232, 240, 0.8)';
const BOLT = BrandColors.accentDark;
const LINK = BrandColors.accentTextDark;
/** Width to height of the art's frame: a one-session card's own shape. */
const ART_FRAME = 1.6;
/** A soft shadow under white type that crosses light parts of the art. */
const ON_ART = { textShadowColor: 'rgba(0, 0, 0, 0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 };

const minutesOf = (legs: WorkoutItem[]) => legs.reduce((sum, w) => sum + calculateWorkoutDurationMinutes(w), 0);
const pointsOf = (legs: WorkoutItem[]) => Math.round(legs.reduce((sum, w) => sum + (w.rookaPoints || 0), 0));
/** "Brick: 60 min sweet spot ride" -> "60 min sweet spot ride": the card already says brick. */
const legTitle = (title: string) => title.replace(/^\s*brick\s*[:\-–—]\s*/i, '') || title;

/**
 * The top of the Today screen: the next session over its sport's art, with the screen's
 * one action (send to watch) and "Why this workout?". A brick (bike then run on one day)
 * is one session here: both legs, their total time and points, and one send for both.
 * Once everything is done it shows the last session as done; with none, the rest day.
 */
export function TodayHeroCard({
  today,
  hasAnyDevices,
  syncingWorkoutId = null,
  syncedWorkoutIds = {},
  onSelectWorkout,
  onSelectActivity,
  onSendToDevice,
  onAdapt,
  onOpenDay,
}: TodayHeroCardProps) {
  const { t } = useLanguage();
  const [whyWorkout, setWhyWorkout] = useState<WorkoutItem | null>(null);
  const [openMethod, setOpenMethod] = useState<TrainingMethodKey | null>(null);

  const units = groupTodaySessions(today?.workouts || []);
  const unplanned = today?.unplannedActivities || [];
  const nextUnit = units.find((legs) => legs.some((w) => !w.isCompleted));
  const legs = nextUnit ?? units[units.length - 1] ?? null;
  const lead = legs?.[0];
  const isRestDay = !lead;
  const isBrick = Boolean(legs && legs.length > 1);
  const allDone = Boolean(lead) && !nextUnit;
  const otherSessions = units.length - 1;
  const pendingLegs = legs ? legs.filter((w) => !w.isCompleted) : [];
  const whyLeg = pendingLegs[0];

  const sport = lead ? lead.type || lead.sport : 'REST';
  const tint = sportColor(getSportColorKey(sport, lead?.title), 'dark');
  const image = lead ? heroImageFor(sport, lead.title) : null;
  const isSynced = pendingLegs.length > 0 && pendingLegs.every((w) => Boolean(w.isSynced || syncedWorkoutIds[w.id]));
  const isSyncing = Boolean(legs?.some((w) => w.id === syncingWorkoutId));
  // Done: the recorded activity of the last leg that has one.
  const doneActivity = legs ? [...legs].reverse().find((w) => w.matchedActivity)?.matchedActivity : undefined;

  const open = (workout?: WorkoutItem) => {
    if (!workout) return;
    Haptics.selectionAsync();
    onSelectWorkout(workout);
  };

  return (
    <View className="gap-y-3">
      <View className="rounded-card overflow-hidden" style={{ backgroundColor: SURFACE, borderWidth: 1, borderColor: BORDER }}>
        {/* Art: the sport's image, or a sport-tinted glow with its glyph */}
        {image ? (
          // The art keeps one frame at the top, the size of a one-session card, and fades into
          // the surface below it. Filling a taller card instead (a brick's legs, a two-line
          // title) zooms the 2:1 art until its subject leaves the card.
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: ART_FRAME }}>
            <Image
              source={image}
              contentFit="cover"
              // Anchored left: the art's subject sits right of centre, which puts it beside the
              // text rather than under it, and the 2:1 art's far right (behind Adapt) is cropped.
              contentPosition="left center"
              transition={150}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
              accessible={false}
            />
            <LinearGradient
              colors={[`rgba(${SURFACE_RGB}, 0)`, SURFACE]}
              locations={[0.6, 1]}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            />
          </View>
        ) : (
          <>
            <LinearGradient
              colors={[`${tint}55`, `${tint}00`]}
              start={{ x: 1, y: 0 }}
              end={{ x: 0.2, y: 0.9 }}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            />
            <View pointerEvents="none" style={{ position: 'absolute', right: -18, top: -8, opacity: 0.22 }}>
              <MaterialCommunityIcons
                name={isRestDay ? 'weather-night' : getSportGlyph(sport, lead?.title)}
                size={170}
                color={isRestDay ? '#94A3B8' : tint}
              />
            </View>
          </>
        )}
        {/* Legibility: dark from the left behind the title, and from the bottom behind the button */}
        <LinearGradient
          colors={[`rgba(${SURFACE_RGB}, 0.9)`, `rgba(${SURFACE_RGB}, 0.55)`, `rgba(${SURFACE_RGB}, 0.15)`]}
          locations={[0, 0.5, 1]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <LinearGradient
          colors={[`rgba(${SURFACE_RGB}, 0)`, `rgba(${SURFACE_RGB}, 0.92)`]}
          locations={[0.35, 0.8]}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />

        <View className="p-4 pb-2">
          {/* Status pill, and Adapt */}
          <View className="flex-row items-center justify-between">
            <StatusPill
              label={isRestDay ? t('home.tomorrowRest') : allDone ? t('common.doneUpper', 'DONE') : t('home.nextUp')}
              color={isRestDay ? '#475569' : SemanticColors.success.main}
              icon={allDone ? 'checkmark-circle' : undefined}
            />
            {!isRestDay && !allDone ? (
              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onAdapt();
                }}
                activeOpacity={0.75}
                accessibilityRole="button"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                className="flex-row items-center gap-1 px-2.5 py-1 rounded-full"
                style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)', borderWidth: 1, borderColor: BORDER }}
              >
                <Ionicons name="flash" size={12} color={MUTED} />
                <Text className="text-xs font-bold" style={{ color: '#FFFFFF' }}>
                  {t('dashboard.adapt', 'Adapt')}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Title */}
          <TouchableOpacity
            onPress={() => open(whyLeg ?? lead)}
            disabled={!lead}
            activeOpacity={0.85}
            accessibilityRole={lead ? 'button' : undefined}
            className="mt-3"
          >
            <Text
              className="text-2xl font-extrabold"
              style={{ color: '#FFFFFF', ...ON_ART }}
              numberOfLines={2}
            >
              {isBrick ? t('home.brickTitle') : lead ? lead.title : t('home.tomorrowRest')}
            </Text>
          </TouchableOpacity>

          {/* A brick's legs, each with its own time and a check once done. Rows hug their text
              (time right after the name) so the art's subject keeps the right side, as on a
              one-session card. */}
          {isBrick && legs ? (
            <View className="mt-3 gap-y-2">
              {legs.map((leg) => {
                const legSport = leg.type || leg.sport;
                const color = sportColor(getSportColorKey(legSport, leg.title), 'dark');
                return (
                  <TouchableOpacity
                    key={leg.id}
                    onPress={() => open(leg)}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    className="flex-row items-center gap-2.5 self-start"
                    style={{ maxWidth: '100%' }}
                  >
                    <View
                      style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: `${color}33` }}
                      className="items-center justify-center"
                    >
                      <MaterialCommunityIcons name={getSportGlyph(legSport, leg.title)} size={16} color={color} />
                    </View>
                    <View className="flex-row items-center gap-1.5" style={{ flexShrink: 1 }}>
                      <Text
                        className="text-base font-semibold"
                        style={{ color: '#FFFFFF', flexShrink: 1, ...ON_ART }}
                        numberOfLines={1}
                      >
                        {legTitle(leg.title)}
                      </Text>
                      <Text className="text-base font-semibold" style={{ color: MUTED, ...ON_ART }}>
                        · {formatDuration(calculateWorkoutDurationMinutes(leg))}
                      </Text>
                    </View>
                    {leg.isCompleted ? <Ionicons name="checkmark-circle" size={16} color={SemanticColors.success.main} /> : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}

          {/* Time and points (a brick's totals), or the rest-day line */}
          {legs ? (
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1.5 mt-2.5">
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="time" size={18} color="#93C5FD" />
                <Text className="text-base font-bold" style={{ color: '#FFFFFF' }}>
                  {formatDuration(minutesOf(legs))}
                </Text>
              </View>
              {pointsOf(legs) > 0 ? (
                <>
                  <Text style={{ color: MUTED }}>·</Text>
                  <View className="flex-row items-center gap-1">
                    <Ionicons name="flash" size={18} color={BOLT} />
                    <Text className="text-base font-bold" style={{ color: '#FFFFFF' }}>
                      {t('home.heroPoints', { points: pointsOf(legs) })}
                    </Text>
                  </View>
                </>
              ) : null}
              {lead && isMethodKey(lead.method) ? (
                <MethodChip method={lead.method} onPress={() => setOpenMethod(lead.method as TrainingMethodKey)} />
              ) : null}
            </View>
          ) : (
            <Text className="text-sm mt-1.5" style={{ color: MUTED }} numberOfLines={2}>
              {unplanned.length > 0
                ? t('dashboard.restDayActiveDetails', 'Planned as a rest day — activity logged below.')
                : t('dashboard.restDayTodayDetails', 'Rest today. Aim for good sleep and some gentle mobility.')}
            </Text>
          )}

          {otherSessions > 0 ? (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                onOpenDay();
              }}
              activeOpacity={0.75}
              accessibilityRole="button"
              className="self-start mt-2"
            >
              <Text className="text-sm font-semibold" style={{ color: MUTED }}>
                {t('home.moreToday', { count: otherSessions })} ›
              </Text>
            </TouchableOpacity>
          ) : null}

          {/* The one action */}
          {lead ? (
            <View className="mt-4">
              <HeroAction
                allDone={allDone}
                hasAnyDevices={hasAnyDevices}
                isSyncing={isSyncing}
                isSynced={isSynced}
                doneActivity={doneActivity}
                onSend={() => onSendToDevice(pendingLegs)}
                onOpenWorkout={() => open(whyLeg ?? lead)}
                onOpenActivity={onSelectActivity}
              />
            </View>
          ) : null}

          {whyLeg ? (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                setWhyWorkout(whyLeg);
              }}
              activeOpacity={0.7}
              accessibilityRole="button"
              className="items-center py-3"
            >
              <Text className="text-base font-bold" style={{ color: LINK }}>
                {t('home.whyThisWorkout')}
              </Text>
            </TouchableOpacity>
          ) : (
            <View className="h-2" />
          )}
        </View>
      </View>

      {unplanned.map((act) => (
        <UnplannedActivityCard key={String(act.id)} activity={act} compact onPress={onSelectActivity} />
      ))}

      <TrainingMethodSheet method={openMethod} from="chip" onClose={() => setOpenMethod(null)} />
      <WhyThisWorkoutSheet
        visible={Boolean(whyWorkout)}
        workout={whyWorkout}
        dayName={today?.dayName || ''}
        onClose={() => setWhyWorkout(null)}
      />
    </View>
  );
}

function StatusPill({ label, color, icon }: { label: string; color: string; icon?: keyof typeof Ionicons.glyphMap }) {
  return (
    <View className="flex-row items-center gap-1 px-3 py-1 rounded-full" style={{ backgroundColor: color }}>
      {icon ? <Ionicons name={icon} size={13} color="#FFFFFF" /> : null}
      <Text className="text-sm font-extrabold uppercase tracking-wider" style={{ color: '#FFFFFF' }}>
        {label}
      </Text>
    </View>
  );
}

/**
 * Send to watch when there is a device, otherwise open the workout. Once done it opens
 * the recorded activity. The pop when the send lands is the old Today card's.
 */
function HeroAction({
  allDone,
  hasAnyDevices,
  isSyncing,
  isSynced,
  doneActivity,
  onSend,
  onOpenWorkout,
  onOpenActivity,
}: {
  allDone: boolean;
  hasAnyDevices: boolean;
  isSyncing: boolean;
  isSynced: boolean;
  doneActivity?: Activity;
  onSend: () => void;
  onOpenWorkout: () => void;
  onOpenActivity?: (activity: Activity) => void;
}) {
  const { t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const wasSyncedRef = useRef(isSynced);

  useEffect(() => {
    if (isSynced && !wasSyncedRef.current && !reducedMotion) {
      scale.value = withSequence(
        withSpring(1.04, { damping: 12, stiffness: 360 }),
        withSpring(1, { damping: 14, stiffness: 260 })
      );
    }
    wasSyncedRef.current = isSynced;
  }, [isSynced, reducedMotion, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  let label: string;
  let icon: keyof typeof Ionicons.glyphMap;
  let onPress: () => void;
  let done = false;
  if (allDone) {
    label = doneActivity ? t('home.viewActivity') : t('home.viewWorkout');
    icon = doneActivity ? 'stats-chart' : 'document-text-outline';
    onPress = doneActivity && onOpenActivity ? () => onOpenActivity(doneActivity) : onOpenWorkout;
  } else if (hasAnyDevices) {
    done = isSynced;
    // The icon carries the check, so drop the one in the "On device ✓" string.
    label = isSynced
      ? t('dashboard.onDevice', 'On device ✓').replace('✓', '').trim()
      : t('dashboard.sendToDevice', 'Send to device');
    icon = isSynced ? 'checkmark-circle' : 'watch-outline';
    onPress = () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onSend();
    };
  } else {
    label = t('home.viewWorkout');
    icon = 'document-text-outline';
    onPress = onOpenWorkout;
  }

  return (
    <Animated.View style={animatedStyle}>
      <TodayActionButton
        onMedia
        label={label}
        icon={icon}
        onPress={onPress}
        loading={isSyncing}
        done={done}
      />
    </Animated.View>
  );
}
