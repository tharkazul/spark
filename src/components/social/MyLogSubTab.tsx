import { Ionicons } from '@expo/vector-icons';
import { BrandColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useActivities } from '../../context/ActivityStore';
import { usePlan } from '../../context/PlanStore';
import { useGamification } from '../../context/GamificationStore';
import { useUser } from '../../context/UserStore';
import { Activity } from '../../types/activity';
import { calculateActivityStreak } from '../../utils/gamification';
import { BottomSheetModal, BottomSheetHeader } from '../ui/BottomSheetModal';
import { Chip } from '../ui/Chip';
import { ActiveQuestSkeleton } from '../skeletons/ActiveQuestSkeleton';
import { EmptyState } from '../ui/EmptyState';
import { StatValue } from '../ui/StatValue';
import { getPaceParts } from '../../utils/paceFormat';
import { formatClock, formatDuration, formatRelativeDayAndTime } from '../../utils/format';
import { getSportArt, SPORT_ART_FOCUS } from '../../utils/sportIcons';
import { getLocaleTag } from '../../locales/i18n';
import { useLanguage } from '../../context/LanguageContext';
import { useSubscription } from '../../context/SubscriptionStore';
import { canAccessQuests } from '../../utils/permissions';
import { QUESTS_ENABLED } from '../../constants/features';
import { PAYWALL_RESULT } from 'react-native-purchases-ui';
import { useRouter } from 'expo-router';

interface MyLogSubTabProps {
  onOpenActivityModal?: (id: string | number, activity?: Partial<Activity>) => void;
}


function CircularProgressChamber({
  progress = 0.75,
  icon,
  iconColor = BrandColors.primary,
  size = 54,
  strokeWidth = 3,
}: {
  progress?: number;
  icon: string;
  iconColor?: string;
  size?: number;
  strokeWidth?: number;
}) {
  const radius = (size - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - Math.min(1, Math.max(0.04, progress)) * circumference;

  return (
    <View
      style={{ width: size, height: size }}
      className="rounded-full items-center justify-center bg-slate-200/50 dark:bg-white/[0.08] border border-slate-300/60 dark:border-white/15 relative"
    >
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="rgba(148, 163, 184, 0.2)"
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={iconColor}
          strokeWidth={strokeWidth}
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
      <Ionicons name={icon as any} size={20} color={iconColor} />
    </View>
  );
}


const THUMB = 64;

/** Moving time in seconds, from whichever field the workout carries. */
function movingSeconds(act: Activity): number {
  const s = (act as any).moving_time_s;
  if (typeof s === 'number' && s > 0) return s;
  if (typeof act.moving_time === 'number' && act.moving_time > 0) return act.moving_time;
  return (act.moving_time_min || 0) * 60;
}

const hasDistance = (act: Activity) => typeof act.distance_km === 'number' && act.distance_km > 0;
const titleOf = (act: Activity, t: (k: string) => string) => act.name || act.sport_type || t('activityDetail.workout');

/**
 * The latest workout, on top of the list: its sport art as a banner, the title, when it
 * was and Garmin's attribution right under it (Garmin's brand rules want it next to the
 * title of every view of their data), then distance, time and pace.
 */
function LatestActivityCard({ activity: act, onPress }: { activity: Activity; onPress: () => void }) {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { t, language } = useLanguage();
  const secs = movingSeconds(act);
  const pace = getPaceParts(act.distance_km, secs, act.sport_type, act.name || (act as any).title, true);
  const when = act.start_date ? formatRelativeDayAndTime(act.start_date, language) : '';
  const divider = <View className="w-px bg-theme-border mx-3 my-1" />;

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
      className="rounded-card overflow-hidden bg-theme-card border border-theme-border"
    >
      <View style={{ aspectRatio: 3.2 }}>
        <Image
          source={getSportArt(act.sport_type || act.type, act.name, scheme)}
          contentFit="cover"
          contentPosition={SPORT_ART_FOCUS}
          transition={150}
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
      </View>
      <View className="px-4 pt-3.5 pb-4">
        <View className="flex-row items-center gap-2">
          <Text className="flex-1 text-xl font-extrabold text-theme-text" numberOfLines={1}>
            {titleOf(act, t)}
          </Text>
          <Ionicons name="chevron-forward" size={20} color={theme.textSecondary} />
        </View>
        <Text className="text-sm font-medium text-theme-muted mt-0.5" numberOfLines={1}>
          {[when, act.garmin_attribution].filter(Boolean).join(' · ')}
        </Text>
        <View className="flex-row items-stretch mt-4">
          {hasDistance(act) ? (
            <>
              <StatValue className="flex-1" label={t('social.distance', 'DISTANCE')} labelPosition="bottom" value={act.distance_km!.toFixed(1)} unit="km" size="lg" align="left" />
              {divider}
              <StatValue className="flex-1" label={t('social.time', 'TIME')} labelPosition="bottom" value={formatClock(secs)} size="lg" align="center" />
              {divider}
              <StatValue className="flex-1" label={pace?.label || t('social.pace', 'PACE')} labelPosition="bottom" value={pace?.value || '--'} unit={pace?.unit} size="lg" align="right" />
            </>
          ) : (
            <>
              <StatValue className="flex-1" label={t('progress.duration', 'DURATION')} labelPosition="bottom" value={formatDuration(secs / 60)} size="lg" align="left" />
              {divider}
              <StatValue className="flex-1" label={t('progress.effort', 'EFFORT')} labelPosition="bottom" value={`+${Math.round(act.rooka_score || act.tss || 0)}`} size="lg" align="right" />
            </>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
}

/** An older workout: art thumbnail, title, date (with Garmin's attribution) and "12.5 km · 25:08". */
function ActivityRow({ activity: act, onPress }: { activity: Activity; onPress: () => void }) {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { t, language } = useLanguage();
  const secs = movingSeconds(act);
  const date = act.start_date
    ? new Date(act.start_date).toLocaleDateString(getLocaleTag(language), { weekday: 'short', day: 'numeric', month: 'short' })
    : '';
  const points = Math.round(act.rooka_score || 0);
  const stats = hasDistance(act)
    ? `${act.distance_km!.toFixed(1)} km · ${formatClock(secs)}`
    : [secs > 0 ? formatDuration(secs / 60) : null, points > 0 ? `+${points} rooka` : null].filter(Boolean).join(' · ');
  const subtitle = [date, act.garmin_attribution].filter(Boolean).join(' · ');

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={[titleOf(act, t), subtitle, stats].filter(Boolean).join(', ')}
      className="flex-row items-center gap-3.5 py-3"
    >
      <View
        style={{ width: THUMB, height: THUMB, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth }}
        className="overflow-hidden bg-theme-inset border-theme-border"
      >
        <Image
          source={getSportArt(act.sport_type || act.type, act.name, scheme)}
          contentFit="cover"
          contentPosition={SPORT_ART_FOCUS}
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
      </View>
      <View className="flex-1">
        <Text className="text-base font-bold text-theme-text" numberOfLines={1}>
          {titleOf(act, t)}
        </Text>
        <Text className="text-sm font-medium text-theme-muted mt-0.5" numberOfLines={1}>
          {subtitle}
        </Text>
        {stats ? (
          <Text style={{ fontVariant: ['tabular-nums'] }} className="text-base font-semibold text-theme-muted mt-0.5" numberOfLines={1}>
            {stats}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
    </TouchableOpacity>
  );
}

export const MyLogSubTab: React.FC<MyLogSubTabProps> = ({ onOpenActivityModal }) => {
  const theme = useTheme();
  const { user } = useUser();
  const { presentPaywall } = useSubscription();
  const router = useRouter();
  const hasQuestAccess = canAccessQuests(user?.subscription_tier);
  const { activities, loading } = useActivities();
  const { t } = useLanguage();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { quests, loading: gamificationLoading, generateQuest: generateNewQuest, swapQuest: swapActiveQuest } = useGamification();

  const [isQuestModalOpen, setIsQuestModalOpen] = useState(false);
  const [questActionLoading, setQuestActionLoading] = useState(false);

  const activeQuest = quests?.find((q) => q.status === 'active') || null;
  const currentProgress = activeQuest
    ? Math.round(activeQuest.current_value !== undefined ? activeQuest.current_value : (activeQuest.progress || 0))
    : 0;
  const targetVal = activeQuest ? Math.round(activeQuest.target_value || 1) : 1;
  const questProgressPercent = activeQuest
    ? (activeQuest.progress_percent !== undefined
        ? activeQuest.progress_percent
        : Math.min(100, Math.round((currentProgress / targetVal) * 100)))
    : 0;

  // Real Streak Calculation
  const visibleActivities = useMemo(() => {
    return activities.filter((a) => !(a as any).is_hidden && ((a as any).is_hidden !== 1));
  }, [activities]);

  const { plan } = usePlan();
  const realStreak = useMemo(() => {
    return calculateActivityStreak(visibleActivities, plan);
  }, [visibleActivities, plan]);

  const handleGenerateQuest = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setQuestActionLoading(true);
    try {
      if (activeQuest) {
        await swapActiveQuest(activeQuest.id);
      } else {
        await generateNewQuest();
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.error('Generate quest error in MyLog:', err);
    } finally {
      setQuestActionLoading(false);
    }
  };

  return (
    <View className="gap-y-7 pb-6">
      {/* SECTION 1: GOAL CRUSHER / STREAK CARD */}
      <View>
        {QUESTS_ENABLED ? (
          <View className="flex-row justify-between items-center mb-2 px-0.5">
            <Text className="text-lg font-extrabold text-theme-text tracking-tight">
              {t('questUi.quests')}
            </Text>
            {hasQuestAccess && (
              <Text className="text-xs font-semibold text-theme-muted">
                {t('common.active')}
              </Text>
            )}
          </View>
        ) : null}

        {QUESTS_ENABLED ? (
          /* 2-CARD FROSTED GLASS ROW */
          <View className="flex-row gap-3">
            {/* CARD 1: ACTIVE QUEST (hidden while quests are parked) */}
            {!hasQuestAccess ? (
            // Quests are a Rooka+ feature: free athletes see an unlock card instead
            <TouchableOpacity
              onPress={async () => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                const res = await presentPaywall('my_log');
                if (res === PAYWALL_RESULT.NOT_PRESENTED || res === PAYWALL_RESULT.ERROR) {
                  router.navigate({ pathname: '/(tabs)/profile', params: { subtab: 'profile' } });
                }
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              className="flex-1 bg-theme-card/90 dark:bg-white/[0.06] border border-theme-border dark:border-white/[0.1] rounded-card p-4 justify-center items-center h-[152px] shadow-xs"
            >
              <Ionicons name="lock-closed-outline" size={24} color={theme.tint} />
              <Text className="text-xs font-bold text-theme-text mt-2 text-center">
                {t('progress.weeklyQuests', 'Weekly quests')}
              </Text>
              <View className="mt-3 px-3 py-1.5 bg-theme-accent/15 rounded-lg">
                <Text className="text-[11px] font-bold text-theme-accent">
                  {t('profile.includedWithRookaPlus', 'Unlock with rooka+')}
                </Text>
              </View>
            </TouchableOpacity>
            ) : gamificationLoading && (!quests || quests.length === 0) ? (
              <ActiveQuestSkeleton variant="tile" />
            ) : activeQuest ? (
              <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                setIsQuestModalOpen(true);
              }}
              activeOpacity={0.8}
              className="flex-1 bg-theme-card/90 dark:bg-white/[0.06] border border-theme-border dark:border-white/[0.1] rounded-card p-4 justify-between h-[152px] shadow-xs"
            >
              <View>
                <Text className="text-xs font-semibold text-theme-muted dark:text-theme-muted">
                  {t('questUi.activeQuest')}
                </Text>
                <Text className="text-xl font-extrabold text-theme-text tracking-tight mt-0.5 font-mono">
                  {`${currentProgress} / ${targetVal}`}
                </Text>
              </View>

              <View className="flex-row items-end justify-between">
                <View className="bg-slate-100 dark:bg-white/10 px-3 py-1 rounded-full border border-theme-border/80 dark:border-white/10">
                  <Text className="text-xs font-bold text-theme-text font-mono">
                    {questProgressPercent}%
                  </Text>
                </View>
                <CircularProgressChamber
                  progress={questProgressPercent / 100}
                  icon="trophy"
                  iconColor={theme.tint}
                />
              </View>
            </TouchableOpacity>
            ) : (
            <TouchableOpacity
              onPress={handleGenerateQuest}
              disabled={questActionLoading}
              activeOpacity={0.8}
              className="flex-1 bg-theme-card/90 dark:bg-white/[0.06] border border-theme-border dark:border-white/[0.1] rounded-card p-4 justify-center items-center h-[152px] shadow-xs"
            >
              <Ionicons name="trophy-outline" size={26} color={theme.tint} />
              <Text className="text-xs font-bold text-theme-text mt-2 text-center">{t('questUi.noActiveQuest')}</Text>
              
              <View className="mt-3 px-3 py-1.5 bg-theme-accent-strong rounded-lg flex-row items-center gap-1">
                {questActionLoading ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <>
                    <Ionicons name="add-circle-outline" size={14} color="white" />
                    <Text className="text-[10px] font-bold text-white uppercase">{t('questUi.start')}</Text>
                  </>
                )}
              </View>
            </TouchableOpacity>
            )}

            {/* CARD 2: STREAK */}
            <View className="flex-1 bg-theme-card/90 dark:bg-white/[0.06] border border-theme-border dark:border-white/[0.1] rounded-card p-4 justify-between h-[152px] shadow-xs">
              <View>
                <Text className="text-xs font-semibold text-theme-muted dark:text-theme-muted">
                  {t('questUi.streak')}
                </Text>
                <Text className="text-xl font-extrabold text-theme-text tracking-tight mt-0.5 font-mono">
                  {realStreak === 1 ? t('questUi.oneDay') : t('questUi.nDays', { count: realStreak })}
                </Text>
              </View>

              <View className="flex-row items-end justify-between">
                <View className="bg-slate-100 dark:bg-white/10 px-2.5 py-1 rounded-full border border-theme-border/80 dark:border-white/10">
                  <Text className="text-xs font-bold text-theme-text">
                    {realStreak > 0 ? t('questUi.keepItUp') : t('questUi.startToday')}
                  </Text>
                </View>
                <CircularProgressChamber
                  progress={realStreak > 0 ? Math.min(1, realStreak / 7) : 0.05}
                  icon="flame"
                  iconColor={theme.warm}
                />
              </View>
            </View>
          </View>
        ) : (
          /* THE STREAK IN ONE LINE */
          <View className="flex-row items-center gap-2.5 px-0.5" accessibilityRole="text">
            <Ionicons name="flame" size={30} color={realStreak > 0 ? theme.warm : theme.textSecondary} />
            <Text className="text-2xl font-extrabold text-theme-text tracking-tight">
              {realStreak === 1
                ? t('progress.streakOne', '1 day streak')
                : realStreak > 1
                ? t('progress.streakMany', '{count} day streak', { count: realStreak })
                : t('progress.streakNone', 'Start a streak today')}
            </Text>
          </View>
        )}
      </View>

      {/* SECTION 2: RECENT WORKOUTS: the latest over its sport art, the rest as rows */}
      <View>
        <Text
          className="text-lg font-extrabold tracking-tight mb-3 px-0.5"
          style={{ color: scheme === 'dark' ? BrandColors.accentTextDark : BrandColors.accentText }}
        >
          {t('progress.recent', 'Recent')}
        </Text>

        {loading && visibleActivities.length === 0 ? (
          <View className="items-center justify-center p-8 bg-theme-card border border-theme-border rounded-card">
            <ActivityIndicator size="large" color={theme.tint} />
            <Text className="text-xs font-bold text-theme-muted mt-3">{t('questUi.loadingActivities')}</Text>
          </View>
        ) : visibleActivities.length === 0 ? (
          <EmptyState
            preset="no-activity"
            badge={t('questUi.historyBadge')}
            title={t('questUi.noWorkoutsTitle')}
            subtitle={t('questUi.noWorkoutsSubtitle')}
          />
        ) : (
          <View>
            <LatestActivityCard
              activity={visibleActivities[0]}
              onPress={() => onOpenActivityModal?.(visibleActivities[0].id, visibleActivities[0])}
            />
            <View className="mt-2">
              {visibleActivities.slice(1).map((act, i) => (
                <React.Fragment key={`act-${String(act.id)}`}>
                  {i > 0 ? (
                    <View style={{ height: StyleSheet.hairlineWidth, marginLeft: THUMB + 14 }} className="bg-theme-border" />
                  ) : null}
                  <ActivityRow activity={act} onPress={() => onOpenActivityModal?.(act.id, act)} />
                </React.Fragment>
              ))}
            </View>
          </View>
        )}
      </View>

      {/* Quest Detail BottomSheetModal */}
      <BottomSheetModal
        visible={isQuestModalOpen}
        onClose={() => setIsQuestModalOpen(false)}
        showHandle
        header={
          <View className="flex-row items-center justify-between mb-4">
            <View className="flex-row items-center gap-3">
              <View className="w-12 h-12 rounded-2xl bg-theme-accent/15 items-center justify-center">
                <Ionicons name="trophy" size={26} color={theme.tint} />
              </View>
              <View>
                <Text className="text-lg font-extrabold text-theme-text">{t('questUi.activeQuest')}</Text>
                <Text className="text-xs text-theme-muted font-bold">{t('questUi.weeklyChallenge')}</Text>
              </View>
            </View>
            {activeQuest?.reward_points ? (
              <Chip
                variant="points"
                size="md"
                label={Math.round(activeQuest.reward_points)}
              />
            ) : null}
          </View>
        }
      >

        <View className="bg-theme-bg p-4 rounded-2xl border border-theme-border/60 mb-5">
          <Text className="text-sm font-bold text-theme-text leading-relaxed font-rajdhani">
            {activeQuest?.description || t('coachExtra.questFallback')}
          </Text>
        </View>

        <View className="mb-6">
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-xs font-bold text-theme-muted">
              {t('questUi.progress', { current: currentProgress, target: targetVal })}
            </Text>
            <Text className="text-sm font-mono font-bold text-theme-accent">
              {questProgressPercent}%
            </Text>
          </View>
          <View className="w-full h-3 bg-theme-bg rounded-full overflow-hidden">
            <View
              className="h-full bg-theme-accent rounded-full"
              style={{ width: `${questProgressPercent}%` }}
            />
          </View>
        </View>

        <View className="flex-row gap-3">
          <TouchableOpacity
            onPress={handleGenerateQuest}
            disabled={questActionLoading}
            className="flex-1 py-3.5 bg-theme-bg border border-theme-border rounded-xl flex-row items-center justify-center gap-2"
          >
            {questActionLoading ? (
              <ActivityIndicator size="small" color={theme.tint} />
            ) : (
              <>
                <Ionicons name="refresh-outline" size={16} color={theme.textSecondary} />
                <Text className="text-xs font-bold text-theme-muted">{t('questUi.swapChallenge')}</Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setIsQuestModalOpen(false)}
            className="flex-1 py-3.5 bg-theme-accent-strong rounded-xl items-center justify-center"
          >
            <Text className="text-xs font-extrabold text-white">{t('common.gotIt')}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </View>
  );
};


