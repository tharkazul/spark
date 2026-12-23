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
import { useColorScheme } from '@/hooks/use-color-scheme';
import { heroImageFor, restHeroImage } from './heroImages';
import { TodayActionButton } from './TodayControls';
import { groupTodaySessions } from './todaySessions';
import { skippedSessionTitle } from '../../../utils/dayActuals';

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
 * The card is a media surface: the sport's art behind the type. It follows the app's light or
 * dark mode with the art (light art on a light card, dark art on a dark one). The surface is
 * the art's own background colour, so the art fades into the card without an edge.
 */
const PALETTES = {
  dark: {
    surface: '#0B1220',
    surfaceRgb: '11, 18, 32',
    border: 'rgba(148, 163, 184, 0.18)',
    text: '#FFFFFF',
    muted: 'rgba(226, 232, 240, 0.8)',
    bolt: BrandColors.accentDark,
    clock: '#93C5FD',
    link: BrandColors.accentTextDark,
    chip: 'rgba(15, 23, 42, 0.55)',
    /** A soft shadow under the type where it crosses bright parts of the art. */
    onArt: { textShadowColor: 'rgba(0, 0, 0, 0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  },
  light: {
    surface: '#F2F6FD',
    surfaceRgb: '242, 246, 253',
    border: 'rgba(148, 163, 184, 0.35)',
    text: '#0F172A',
    muted: 'rgba(51, 65, 85, 0.85)',
    bolt: BrandColors.accentStrong,
    clock: BrandColors.accentDark,
    link: BrandColors.accentText,
    chip: 'rgba(255, 255, 255, 0.75)',
    onArt: { textShadowColor: 'rgba(255, 255, 255, 0.7)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  },
} as const;
/** Width to height of the art's frame: a one-session card's own shape. */
const ART_FRAME = 1.6;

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
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const P = PALETTES[scheme];
  const [whyWorkout, setWhyWorkout] = useState<WorkoutItem | null>(null);
  const [openMethod, setOpenMethod] = useState<TrainingMethodKey | null>(null);

  const units = groupTodaySessions(today?.workouts || []);
  const unplanned = today?.unplannedActivities || [];
  const nextUnit = units.find((legs) => legs.some((w) => !w.isCompleted));
  const legs = nextUnit ?? units[units.length - 1] ?? null;
  const lead = legs?.[0];
  const isRestDay = !lead;
  const skippedTitle = isRestDay ? skippedSessionTitle(today?.workouts) : null;
  const isBrick = Boolean(legs && legs.length > 1);
  const allDone = Boolean(lead) && !nextUnit;
  const otherSessions = units.length - 1;
  const pendingLegs = legs ? legs.filter((w) => !w.isCompleted) : [];
  const whyLeg = pendingLegs[0];

  const sport = lead ? lead.type || lead.sport : 'REST';
  const image = lead ? heroImageFor(sport, lead.title, scheme) : restHeroImage(scheme);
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
      <View className="rounded-card overflow-hidden" style={{ backgroundColor: P.surface, borderWidth: 1, borderColor: P.border }}>
        {/* Art. A session's art keeps one frame at the top, the size of a one-session card, and
            fades into the surface below it: filling a taller card instead (a brick's legs, a
            two-line title) zooms the 2:1 art until its subject leaves the card. The rest-day
            card is short and has no button, so its art fills the card's height and the scene on
            the couch, in the lower half, stays in view; it starts a fifth of the way in, with
            its left edge faded into the surface, so the plant and the cat stay clear of the text. */}
        <View
          pointerEvents="none"
          style={
            isRestDay
              ? { position: 'absolute', top: 0, left: '20%', right: 0, bottom: 0 }
              : { position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: ART_FRAME }
          }
        >
          <Image
            source={image}
            contentFit="cover"
            // Anchored left: the art's subject sits right of centre, which puts it beside the
            // text rather than under it, and the 2:1 art's far right (behind Adapt) is cropped.
            // The rest-day art is anchored right: when the card is tall enough to crop it, the
            // empty left goes rather than the scene.
            contentPosition={isRestDay ? 'right center' : 'left center'}
            transition={150}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            accessible={false}
          />
          {isRestDay ? (
            <LinearGradient
              colors={[P.surface, `rgba(${P.surfaceRgb}, 0)`]}
              locations={[0, 0.25]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            />
          ) : (
            <LinearGradient
              colors={[`rgba(${P.surfaceRgb}, 0)`, P.surface]}
              locations={[0.6, 1]}
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            />
          )}
        </View>
        {/* Legibility: dark from the left behind the title, and from the bottom behind the
            button. The rest-day art's left side is empty, so a lighter fade is enough there. */}
        <LinearGradient
          colors={
            isRestDay
              ? [`rgba(${P.surfaceRgb}, 0.85)`, `rgba(${P.surfaceRgb}, 0.35)`, `rgba(${P.surfaceRgb}, 0)`]
              : [`rgba(${P.surfaceRgb}, 0.9)`, `rgba(${P.surfaceRgb}, 0.55)`, `rgba(${P.surfaceRgb}, 0.15)`]
          }
          locations={isRestDay ? [0, 0.45, 0.7] : [0, 0.5, 1]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        {isRestDay ? null : (
          <LinearGradient
            colors={[`rgba(${P.surfaceRgb}, 0)`, `rgba(${P.surfaceRgb}, 0.92)`]}
            locations={[0.35, 0.8]}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
          />
        )}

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
                style={{ backgroundColor: P.chip, borderWidth: 1, borderColor: P.border }}
              >
                <Ionicons name="flash" size={12} color={P.muted} />
                <Text className="text-xs font-bold" style={{ color: P.text }}>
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
              // Wraps before the art's subject, which stands in the right fifth of the card
              style={{ color: P.text, ...P.onArt, maxWidth: lead ? '80%' : undefined }}
              numberOfLines={3}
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
                const color = sportColor(getSportColorKey(legSport, leg.title), scheme);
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
                        style={{ color: P.text, flexShrink: 1, ...P.onArt }}
                        numberOfLines={1}
                      >
                        {legTitle(leg.title)}
                      </Text>
                      <Text className="text-base font-semibold" style={{ color: P.muted, ...P.onArt }}>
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
                <Ionicons name="time" size={18} color={P.clock} />
                <Text className="text-base font-bold" style={{ color: P.text }}>
                  {formatDuration(minutesOf(legs))}
                </Text>
              </View>
              {pointsOf(legs) > 0 ? (
                <>
                  <Text style={{ color: P.muted }}>·</Text>
                  <View className="flex-row items-center gap-1">
                    <Ionicons name="flash" size={18} color={P.bolt} />
                    <Text className="text-base font-bold" style={{ color: P.text }}>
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
            // The left half only: the rest-day art's scene is on the right.
            <Text className="text-sm mt-1.5" style={{ color: P.muted, maxWidth: '45%' }} numberOfLines={4}>
              {skippedTitle && unplanned.length === 0
                ? skippedTitle
                : unplanned.length > 0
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
              <Text className="text-sm font-semibold" style={{ color: P.muted }}>
                {t('home.moreToday', { count: otherSessions })} ›
              </Text>
            </TouchableOpacity>
          ) : null}

          {/* The one action */}
          {lead ? (
            <View className="mt-4">
              <HeroAction
                onDarkCard={scheme === 'dark'}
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
              <Text className="text-base font-bold" style={{ color: P.link }}>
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
  onDarkCard,
  allDone,
  hasAnyDevices,
  isSyncing,
  isSynced,
  doneActivity,
  onSend,
  onOpenWorkout,
  onOpenActivity,
}: {
  onDarkCard: boolean;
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
        onMedia={onDarkCard}
        label={label}
        icon={icon}
        onPress={onPress}
        loading={isSyncing}
        done={done}
      />
    </Animated.View>
  );
}
