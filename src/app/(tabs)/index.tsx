import { useTheme } from '@/hooks/use-theme';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
// React Navigation's own hooks: expo-router's versions subscribe to the navigation
// state, which redrew this whole screen on every tab switch.
import { useFocusEffect, useNavigation } from 'expo-router/react-navigation';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sportFamily, track } from '../../services/analytics';
import {
  Alert,
  AppState,
  Animated as RNAnimated,
  DeviceEventEmitter,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import Animated, { FadeInDown, FadeOutUp, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { ScreenHeaderTitleRow } from '../../components/ui/ScreenHeaderTitleRow';
import { PagerTabs } from '../../components/ui/PagerTabs';
import { PagerLockContext } from '../../context/PagerLockContext';
import { useSeason } from '../../context/SeasonStore';
import { TrainingMethodBanner } from '../../components/training/TrainingMethodBanner';
import { normalizeSportType } from '../../utils/disciplineConfig';
import { getVisibleDayActivities, matchDayActivities } from '../../utils/dayActuals';
import { useTabBarInset } from '../../hooks/useTabBarInset';
import { useReviewPrompt } from '../../hooks/useReviewPrompt';
import { garminTakesWorkouts, useConnectedDevices } from '../../hooks/useConnectedDevices';
import { sendWorkoutToTrainerDay } from '../../services/deviceSyncService';
import { useActivities } from '../../context/ActivityStore';
import { useCoachChat } from '../../context/CoachChatStore';
import { useLanguage } from '../../context/LanguageContext';
import { usePlan } from '../../context/PlanStore';
import { useHealth } from '../../context/HealthStore';
import { useTabBar } from '../../context/TabBarContext';
import { useUser } from '../../context/UserStore';
import { useSubscription } from '../../context/SubscriptionStore';
import { canEditWorkouts } from '../../utils/permissions';
import { planApi } from '../../services/apiServices';

import { DetailedDayCard } from '../../components/dashboard/DetailedDayCard';
import { EarlierDaysToggle, WeekProgressSummary } from '../../components/dashboard/WeekPageParts';
import { TodaysPlanSkeleton } from '../../components/skeletons/TodaysPlanSkeleton';
import { HomeAskCoachCard } from '../../components/home/HomeAskCoachCard';

// The "Ask your coach" card on Today. Hidden since 23 Nov 2026 (testers found Home cluttered);
// set to true to bring it back. Its code is untouched in components/home/HomeAskCoachCard.tsx.
const SHOW_HOME_ASK_COACH = false;
import { HomeStravaCard } from '../../components/home/HomeStravaCard';
import { HomeSurveyCard } from '../../components/home/HomeSurveyCard';
import { HomeWeek1SetupCard } from '../../components/home/HomeWeek1SetupCard';
import { TodayHeroCard } from '../../components/home/today/TodayHeroCard';
import { TodayRecoverySection } from '../../components/home/today/TodayRecoverySection';
import { TodayUpcomingRows } from '../../components/home/today/TodayUpcomingRows';
import { TodayWeekStrip } from '../../components/home/today/TodayWeekStrip';
import { getLocaleTag } from '../../locales/i18n';
import { getWeek1WorkoutDoneKey, WEEK1_SETUP_EVENT } from '../../utils/week1Setup';
import { weatherService, DayWeather, WeatherAttribution as WeatherAttributionInfo } from '../../services/weatherService';
import { WeatherAttribution } from '../../components/ui/WeatherAttribution';

import { AdaptPlanModal } from '../../components/dashboard/AdaptPlanModal';
import { AddWorkoutModal } from '../../components/dashboard/AddWorkoutModal';
import { PlannedWorkoutSheet } from '../../components/dashboard/PlannedWorkoutSheet';
import { WhyThisWorkoutSheet } from '../../components/dashboard/WhyThisWorkoutSheet';
import { InvitePartnerModal } from '../../components/dashboard/InvitePartnerModal';
import { LogActivityModal } from '../../components/dashboard/LogActivityModal';
import { LogNiggleModal } from '../../components/dashboard/LogNiggleModal';
import { LogWeightModal } from '../../components/dashboard/LogWeightModal';

import {
  DayAgenda,
  WorkoutItem,
} from '../../types/dashboard';
import { calculateWorkoutDurationMinutes, formatDuration } from '../../utils/format';

function getMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setHours(0, 0, 0, 0);
  return new Date(d.setDate(diff));
}

function formatDateToYYYYMMDD(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const getLocaleCode = (lang: string) => {
  switch (lang) {
    case 'nl': return 'nl-NL';
    case 'de': return 'de-DE';
    case 'es': return 'es-ES';
    case 'fr': return 'fr-FR';
    case 'pt': return 'pt-PT';
    default: return 'en-US';
  }
};

function formatShortDate(d: Date, lang = 'en'): string {
  return d.toLocaleDateString(getLocaleCode(lang), { month: 'short', day: 'numeric' });
}

export default function PlanningHomeScreen() {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const theme = useTheme();
  const router = useRouter();
  const { editWorkout: editWorkoutParam } = useLocalSearchParams<{ editWorkout?: string }>();
  const { user, refreshUser } = useUser();
  const { isSubscribed, presentPaywall } = useSubscription();
  const canEdit = canEditWorkouts(user?.subscription_tier, isSubscribed);
  const { sendMessage, unreadCount } = useCoachChat();
  const { t, language } = useLanguage();
  const tabBarInset = useTabBarInset();
  const { plan, loading: planLoading, refreshPlan, addWorkout, updateWorkout, deleteWorkout, pushForward } = usePlan();
  const { activities, refreshActivities, syncGarmin } = useActivities();
  const { refreshNiggles } = useHealth();
  const { hasAnyDevices, hasTrainerDay, isSyncing, syncWorkouts } = useConnectedDevices();
  const [isSyncedSuccess, setIsSyncedSuccess] = useState(false);
  const [syncingWorkoutId, setSyncingWorkoutId] = useState<string | null>(null);
  const [syncedWorkoutIds, setSyncedWorkoutIds] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAdaptModalOpen, setIsAdaptModalOpen] = useState(false);
  const [isWeightModalOpen, setIsWeightModalOpen] = useState(false);
  const [isNiggleModalOpen, setIsNiggleModalOpen] = useState(false);
  const [isLogActivityOpen, setIsLogActivityOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [workoutToInvite, setWorkoutToInvite] = useState<WorkoutItem | null>(null);
  useReviewPrompt(
    plan,
    !(isAddModalOpen || isAdaptModalOpen || isWeightModalOpen || isNiggleModalOpen || isLogActivityOpen || isInviteModalOpen),
  );
  const [weatherForecast, setWeatherForecast] = useState<Record<string, DayWeather>>({});
  const [weatherAttribution, setWeatherAttribution] = useState<WeatherAttributionInfo | null>(null);

  // The Planning tab is a two-page swipe pager, like Progress: Today (home,
  // what matters now) and Week (the full agenda). It opens on Today.
  const { width: SCREEN_WIDTH } = useWindowDimensions();
  const pagerRef = useRef<ScrollView>(null);
  const pagerScrollX = useRef(new RNAnimated.Value(0)).current;
  const [pageIndex, setPageIndex] = useState(0);
  const pageIndexRef = useRef(0);
  const setPage = useCallback((page: number) => {
    pageIndexRef.current = page;
    setPageIndex(page);
  }, []);
  const [isPagerLocked, setIsPagerLocked] = useState(false);
  const navigation = useNavigation();
  // A horizontal drag that belongs to a child (the week strip) must move
  // neither this Today/Week pager nor the app's tab pager around it.
  const lockPagers = useCallback(
    (locked: boolean) => {
      setIsPagerLocked(locked);
      navigation.setOptions({ swipeEnabled: !locked } as any);
    },
    [navigation]
  );
  // A day to select once a weekStart change lands (the weekStart effect would
  // otherwise reset the selection to today).
  const pendingSelectIndexRef = useRef<number | null>(null);
  const { data: seasonData, refresh: refreshSeason } = useSeason();
  // A new weekly plan or a method switch in chat changes the plan's method tags; the block
  // banner comes with the season, so fetch it again when they change (not on every plan load).
  const planMethodsKey = useMemo(
    () => plan.map((w: any) => (w.method ? `${w.date}:${w.method}` : '')).filter(Boolean).join(','),
    [plan]
  );
  const lastPlanMethodsKey = useRef<string | null>(null);
  useEffect(() => {
    if (lastPlanMethodsKey.current !== null && lastPlanMethodsKey.current !== planMethodsKey) refreshSeason();
    lastPlanMethodsKey.current = planMethodsKey;
  }, [planMethodsKey, refreshSeason]);
  const [askDraft, setAskDraft] = useState('');
  const askInputRef = useRef<TextInput>(null);

  const loadWeather = useCallback(async () => {
    try {
      const forecast = await weatherService.getForecast();
      setWeatherForecast(forecast.days);
      setWeatherAttribution(forecast.attribution);
    } catch (e) {
      console.warn('[PlanningHomeScreen] Weather load failed:', e);
    }
  }, []);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    try {
      const tasks: Promise<any>[] = [
        refreshPlan(),
        refreshActivities(),
        loadWeather(),
      ];

      if (refreshSeason) tasks.push(refreshSeason());
      if (refreshUser) tasks.push(refreshUser());
      if (refreshNiggles) tasks.push(refreshNiggles());

      if (garminTakesWorkouts(user)) {
        tasks.push(syncGarmin().catch(() => {}));
      }
      // Strava is not asked here: its webhook brings new activities to the server, and
      // refreshActivities reads them there (Strava doesn't allow polling).

      await Promise.allSettled(tasks);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.warn('[PlanningHomeScreen] Pull-to-refresh failed:', err);
    } finally {
      setIsRefreshing(false);
    }
  }, [
    refreshPlan,
    refreshActivities,
    loadWeather,
    refreshSeason,
    refreshUser,
    refreshNiggles,
    syncGarmin,
    user,
  ]);

  useEffect(() => {
    loadWeather();
    // Profile -> Home town changed: show the new town's forecast straight away.
    const sub = DeviceEventEmitter.addListener('homeTownChanged', loadWeather);
    // Back from the background (maybe days later): the 3-hour cache decides whether this calls the server.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') loadWeather();
    });
    return () => {
      sub.remove();
      appStateSub.remove();
    };
  }, [loadWeather]);

  useEffect(() => {
    refreshPlan();
    const sub = DeviceEventEmitter.addListener('openQuickActionModal', (action: string) => {
      if (action === 'weight') {
        setIsWeightModalOpen(true);
      } else if (action === 'workout') {
        if (!canEdit) {
          presentPaywall('planning');
          return;
        }
        setIsAddModalOpen(true);
      } else if (action === 'injury') {
        setIsNiggleModalOpen(true);
      } else if (action === 'activity') {
        setIsLogActivityOpen(true);
      }
    });
    return () => sub.remove();
  }, [canEdit, presentPaywall]);

  const { notifyScroll, notifyScrollEnd } = useTabBar();
  const part3ScrollViewRef = useRef<ScrollView>(null);

  const [recordedWeight, setRecordedWeight] = useState<number>(user?.athlete_metrics?.weight_kg || 0);
  const [selectedWorkoutForEdit, setSelectedWorkoutForEdit] = useState<WorkoutItem | null>(null);
  // The workout page, to read. It keeps its workout while it slides away.
  const [workoutToRead, setWorkoutToRead] = useState<WorkoutItem | null>(null);
  const [isWorkoutPageOpen, setIsWorkoutPageOpen] = useState(false);
  const [whyWorkout, setWhyWorkout] = useState<WorkoutItem | null>(null);
  // What a button on the workout page does once the page has closed: iOS shows no other
  // sheet while one is still closing.
  const afterWorkoutPageRef = useRef<(() => void) | null>(null);
  const closeWorkoutPage = (next?: () => void) => {
    afterWorkoutPageRef.current = next ?? null;
    setIsWorkoutPageOpen(false);
  };

  // Selected week start date (defaults to Monday of current week)
  const currentMonday = useMemo(() => getMonday(new Date()), []);
  const [weekStart, setWeekStart] = useState<Date>(() => getMonday(new Date()));
  const isCurrentWeek = weekStart.getTime() === currentMonday.getTime();

  const initialTodayIndex = (new Date().getDay() + 6) % 7;
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(initialTodayIndex);
  // This week's days before today stay folded into one row until it is tapped. Opening it
  // holds for that week only (the Monday's time), so another week starts folded again.
  const [earlierOpenFor, setEarlierOpenFor] = useState<number | null>(null);
  const [dayYPositions, setDayYPositions] = useState<Record<number, number>>({});
  const dayYPositionsRef = useRef<Record<number, number>>({});
  const dayCardRefs = useRef<(View | null)[]>([]);
  const pendingScrollIndexRef = useRef<number | null>(initialTodayIndex);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollToSelectedDay = useCallback((targetIdx: number, animated = true) => {
    const el = dayCardRefs.current[targetIdx];
    if (el && part3ScrollViewRef.current) {
      el.measureLayout(
        part3ScrollViewRef.current as any,
        (_x, y) => {
          part3ScrollViewRef.current?.scrollTo({
            y: Math.max(0, y - 8),
            animated,
          });
        },
        () => {
          const cachedY = dayYPositionsRef.current[targetIdx];
          if (typeof cachedY === 'number') {
            part3ScrollViewRef.current?.scrollTo({
              y: Math.max(0, cachedY - 8),
              animated,
            });
          }
        }
      );
    } else {
      const cachedY = dayYPositionsRef.current[targetIdx];
      if (typeof cachedY === 'number') {
        part3ScrollViewRef.current?.scrollTo({
          y: Math.max(0, cachedY - 8),
          animated,
        });
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      // After the tab slide, so drawing the fresh plan doesn't hold the slide back.
      const refreshTimer = setTimeout(refreshPlan, 400);
      const currentMon = getMonday(new Date());
      setWeekStart((prev) => (prev.getTime() === currentMon.getTime() ? prev : currentMon));
      const todayIdx = (new Date().getDay() + 6) % 7;
      setSelectedDayIndex(todayIdx);
      pendingScrollIndexRef.current = todayIdx;

      // Scroll immediately if position is already cached
      const immediateY = dayYPositionsRef.current[todayIdx];
      if (typeof immediateY === 'number') {
        part3ScrollViewRef.current?.scrollTo({
          y: Math.max(0, immediateY - 8),
          animated: false,
        });
      }

      const scrollToToday = (delay: number, animated = true) =>
        setTimeout(() => {
          scrollToSelectedDay(todayIdx, animated);
        }, delay);

      const t1 = scrollToToday(80, true);
      const t2 = scrollToToday(250, true);
      const t3 = setTimeout(() => {
        scrollToSelectedDay(todayIdx, true);
        pendingScrollIndexRef.current = null;
      }, 450);

      return () => {
        clearTimeout(refreshTimer);
        clearTimeout(t1);
        clearTimeout(t2);
        clearTimeout(t3);
      };
    }, [refreshPlan, scrollToSelectedDay, setWeekStart])
  );

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  const handleSelectDay = useCallback((idx: number) => {
    Haptics.selectionAsync();
    setSelectedDayIndex(idx);
    pendingScrollIndexRef.current = idx;

    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
    }

    // 1. Immediate scroll attempt
    scrollToSelectedDay(idx, true);

    // 2. Mid-transition scroll
    setTimeout(() => {
      scrollToSelectedDay(idx, true);
    }, 80);

    // 3. Post-transition exact alignment
    scrollTimerRef.current = setTimeout(() => {
      scrollToSelectedDay(idx, true);
      pendingScrollIndexRef.current = null;
    }, 240);
  }, [scrollToSelectedDay]);

  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayYYYYMMDD = formatDateToYYYYMMDD(now);

  const dayOfWeekShort = now.toLocaleDateString(getLocaleCode(language), { weekday: 'short' });
  const dayOfWeekUpper = dayOfWeekShort.toUpperCase();
  const monthShort = now.toLocaleDateString(getLocaleCode(language), { month: 'short' });
  const dayNum = now.getDate();
  const todayDateStr = `${monthShort} ${dayNum}`;

  const [targetAddDay, setTargetAddDay] = useState<{ dayName: string; dateStr: string; fullDate?: string }>({
    dayName: dayOfWeekUpper,
    dateStr: todayDateStr,
    fullDate: todayYYYYMMDD,
  });

  const handlePrevWeek = () => {
    Haptics.selectionAsync();
    dayYPositionsRef.current = {};
    part3ScrollViewRef.current?.scrollTo({ y: 0, animated: false });
    setWeekStart((prev) => {
      const d = new Date(prev);
      d.setDate(d.getDate() - 7);
      return d;
    });
  };

  const handleNextWeek = () => {
    Haptics.selectionAsync();
    dayYPositionsRef.current = {};
    part3ScrollViewRef.current?.scrollTo({ y: 0, animated: false });
    setWeekStart((prev) => {
      const d = new Date(prev);
      d.setDate(d.getDate() + 7);
      return d;
    });
  };

  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  const weekRangeLabel = `${formatShortDate(weekStart, language)} – ${formatShortDate(weekEnd, language)}`;

  // Compute 7-Day Agenda Dynamically from weekStart
  const DAYS_HEADER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  const buildAgenda = (start: Date): DayAgenda[] =>
    DAYS_HEADER.map((dayName, idx) => {
      const dayDate = new Date(start);
      dayDate.setDate(dayDate.getDate() + idx);
      dayDate.setHours(0, 0, 0, 0);

      const dateYYYYMMDD = formatDateToYYYYMMDD(dayDate);
      const dateStr = formatShortDate(dayDate, language);
      const isToday = dateYYYYMMDD === todayYYYYMMDD;
      const isPast = dayDate < todayMidnight;

      const dayActivities = getVisibleDayActivities(activities, dateYYYYMMDD);
      let workouts: WorkoutItem[] = [];

      if (plan && plan.length > 0) {
        const dbWorkouts = plan.filter((w) => w.date === dateYYYYMMDD);
        workouts = dbWorkouts.map((w) => {
          // Calculate duration safely using calculateWorkoutDurationMinutes (fixes 2-min swim bug)
          const durMins = calculateWorkoutDurationMinutes(w);
          const durStr = `${durMins} min`;

          let parsedSteps = [];
          if (w.steps_json && typeof w.steps_json === 'string') {
            try {
              parsedSteps = JSON.parse(w.steps_json);
            } catch (e) {}
          }

          const rawId = w.id !== undefined && w.id !== null && String(w.id) !== 'undefined' && String(w.id) !== 'null' && String(w.id) !== ''
            ? String(w.id)
            : `${w.date || dateYYYYMMDD}:${w.sport || 'RUN'}:${w.title || w.description || 'workout'}`;

          return {
            id: rawId,
            day: w.day || dayName,
            dateStr: w.dateStr || dateStr,
            date: w.date || dateYYYYMMDD,
            type: (w.sport as any) || 'RUN',
            sport: (w.sport as any) || 'RUN',
            title: w.title || w.description || t('planningExtra.plannedWorkout'),
            duration: durStr,
            rookaPoints: String(w.sport).toUpperCase() === 'REST' ? 0 : w.target_rooka || 0,
            sparkPoints: w.target_spark || 0,
            isStructured: parsedSteps.length > 0,
            isCompleted: Boolean(w.isCompleted),
            actualMetrics: w.actualMetrics,
            executionScore: w.executionScore,
            steps: parsedSteps,
            notes: w.details,
            isCoachCreated: w.source !== 'user' && w.source !== 'template',
            isTemplate: w.source === 'template',
            source: w.source,
            method: w.method || undefined,
            coachNote:
              w.source !== 'user' && w.source !== 'template' && w.details && w.details.trim().length > 0
                ? w.details.trim()
                : undefined,
          } as WorkoutItem;
        });
      }

      const { matchedByWorkoutId, unplannedActivities } = matchDayActivities(workouts, dayActivities);
      workouts = workouts.map((w) => {
        const matched = matchedByWorkoutId[w.id];
        if (!matched) return w;
        return {
          ...w,
          isCompleted: true,
          matchedActivity: matched,
        };
      });

      return {
        dayName,
        dateStr,
        fullDate: dateYYYYMMDD,
        isToday,
        isPast,
        workouts,
        loggedActivities: dayActivities,
        unplannedActivities,
      };
    });

  const shiftWeeks = (d: Date, n: number) => {
    const out = new Date(d);
    out.setDate(out.getDate() + n * 7);
    return out;
  };

  const weeklyAgenda = buildAgenda(weekStart);

  // Home always shows today and tomorrow, whichever week the Week view is on.
  const homeMonday = getMonday(now);
  const homeAgenda = [...buildAgenda(homeMonday), ...buildAgenda(shiftWeeks(homeMonday, 1))];
  const homeWeek = homeAgenda.slice(0, 7);
  const todayAgenda = homeAgenda.find((d) => d.isToday);
  const tomorrowDate = new Date(todayMidnight);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowYYYYMMDD = formatDateToYYYYMMDD(tomorrowDate);
  const tomorrowAgenda = homeAgenda.find((d) => d.fullDate === tomorrowYYYYMMDD);
  const upcomingHomeWorkouts = homeAgenda
    .filter((d) => !d.isPast)
    .flatMap((d) => d.workouts);

  // "Thursday 17 Dec" under the title, with today's weather when there is a forecast.
  const longDate = now.toLocaleDateString(getLocaleTag(language), { weekday: 'long', day: 'numeric', month: 'short' });
  const headerDate = longDate.charAt(0).toUpperCase() + longDate.slice(1);
  const todayWeather = weatherForecast[todayYYYYMMDD];

  // Week summary calculations
  const allActiveWorkouts = weeklyAgenda.flatMap((d) =>
    d.workouts.filter((w) => String(w.type).toUpperCase() !== 'REST')
  );
  const totalPlannedCount = allActiveWorkouts.length;
  const totalPoints = Math.round(
    allActiveWorkouts.reduce((sum, w) => sum + (w.rookaPoints || 0), 0)
  );
  // This week's days before today fold into one row, except the one that is open.
  const todayIdxInWeek = weeklyAgenda.findIndex((d) => d.isToday);
  const showEarlierDays = earlierOpenFor === weekStart.getTime();
  const isFoldedDay = (idx: number) => isCurrentWeek && idx < todayIdxInWeek && idx !== selectedDayIndex;
  const firstFoldedIdx = weeklyAgenda.findIndex((_, idx) => isFoldedDay(idx));
  // The fold row rides at the top of the first day shown at or after it, so scrolling to
  // that day (today, as the page opens) keeps the row in view right above it.
  const foldRowHostIdx =
    firstFoldedIdx < 0
      ? -1
      : weeklyAgenda.findIndex((_, idx) => idx >= firstFoldedIdx && (showEarlierDays || !isFoldedDay(idx)));

  // Same rule as the Home week dots: a past day with a session that wasn't done.
  const weekHasMissed = weeklyAgenda.some(
    (d) =>
      d.isPast &&
      !d.isToday &&
      d.workouts.some((w) => String(w.type).toUpperCase() !== 'REST' && !w.isCompleted)
  );

  useEffect(() => {
    if (pendingSelectIndexRef.current !== null) {
      setSelectedDayIndex(pendingSelectIndexRef.current);
      pendingSelectIndexRef.current = null;
      return;
    }
    const todayIdx = weeklyAgenda.findIndex((d) => d.isToday);
    setSelectedDayIndex(todayIdx >= 0 ? todayIdx : 0);
  }, [weekStart]);

  const handleOpenAddModal = (dayName = dayOfWeekUpper, dateStr = todayDateStr, knownFullDate?: string) => {
    if (!canEdit) {
      presentPaywall('planning');
      return;
    }
    setSelectedWorkoutForEdit(null);
    const dayIdx = weeklyAgenda.findIndex((d) => d.dayName === dayName || d.dateStr === dateStr);
    let fullDate = knownFullDate || todayYYYYMMDD;
    if (!knownFullDate && dayIdx >= 0) {
      const targetDate = new Date(weekStart);
      targetDate.setDate(targetDate.getDate() + dayIdx);
      fullDate = formatDateToYYYYMMDD(targetDate);
    }
    setTargetAddDay({ dayName, dateStr, fullDate });
    setIsAddModalOpen(true);
  };

  /** Free athletes add a workout through the coach: the question is ready in the chat, not sent. */
  const handleAskCoachToAdd = (day: DayAgenda) => {
    const date = new Date(`${day.fullDate || todayYYYYMMDD}T12:00:00`);
    const label = date.toLocaleDateString(getLocaleTag(language), { weekday: 'long', day: 'numeric', month: 'long' });
    router.push({ pathname: '/(tabs)/coach', params: { draft: t('dashboard.askCoachToAddDraft', { day: label }) } });
  };

  const openAdapt = () => {
    track('adapt_opened');
    setIsAdaptModalOpen(true);
  };

  // `from` is where the workout was opened, for the usage statistics.
  const handleSelectWorkoutForEdit = (
    workout: WorkoutItem,
    options?: { edit?: boolean },
    from: 'today_card' | 'agenda' | 'other' = 'other'
  ) => {
    track('workout_opened', { sport: sportFamily(workout.type), from });
    if (!options?.edit) {
      setWorkoutToRead(workout);
      setIsWorkoutPageOpen(true);
      return;
    }
    openEditor(workout);
  };

  const openEditor = (workout: WorkoutItem) => {
    if (!canEdit) {
      presentPaywall('planning');
      return;
    }
    setSelectedWorkoutForEdit(workout);
    if (workout.day && workout.dateStr) {
      const dayIdx = weeklyAgenda.findIndex(
        (d) => d.dayName === workout.day || d.dateStr === workout.dateStr
      );
      let fullDate = workout.date || todayYYYYMMDD;
      // A plan entry carries its own YYYY-MM-DD; only fall back to the week lookup without one.
      if (!/^\d{4}-\d{2}-\d{2}$/.test(workout.date || '') && dayIdx >= 0) {
        const targetDate = new Date(weekStart);
        targetDate.setDate(targetDate.getDate() + dayIdx);
        fullDate = formatDateToYYYYMMDD(targetDate);
      }
      setTargetAddDay({ dayName: workout.day, dateStr: workout.dateStr, fullDate });
    }
    setIsAddModalOpen(true);
  };

  // "Edit workout" in the coach chat's workout sheet sends the athlete here with the workout's
  // id: open the editor on it, from the week it is in, once the plan has it.
  useEffect(() => {
    if (!editWorkoutParam) return;
    const row = plan.find((p) => String(p.id) === editWorkoutParam);
    if (!row && planLoading) return;
    // After the tab slide, as the plan refresh on focus waits for it.
    const timer = setTimeout(() => {
      router.setParams({ editWorkout: undefined });
      if (!row) return;
      const item = buildAgenda(getMonday(new Date(`${row.date}T12:00:00`)))
        .flatMap((d) => d.workouts)
        .find((w) => w.id === editWorkoutParam);
      if (item) handleSelectWorkoutForEdit(item, { edit: true });
    }, 300);
    return () => clearTimeout(timer);
    // Runs for a new id, or when the plan it waits for arrives; not on every redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editWorkoutParam, plan, planLoading]);

  const handleSaveWorkout = async (workoutData: Omit<WorkoutItem, 'id'>, existingId?: string) => {
    const matchedDay = weeklyAgenda.find(
      (d) => d.dayName === workoutData.day || d.dateStr === workoutData.dateStr
    );
    const targetDateStr = matchedDay ? matchedDay.dateStr : targetAddDay.dateStr;

    const dayIdx = weeklyAgenda.findIndex((d) => d.dateStr === targetDateStr);
    const targetDate = new Date(weekStart);
    if (dayIdx >= 0) targetDate.setDate(targetDate.getDate() + dayIdx);
    // The modal was opened for a known date (set by the add/edit handlers);
    // the week lookup is only a fallback, since Home can show a different week.
    const targetYYYYMMDD = targetAddDay.fullDate || formatDateToYYYYMMDD(targetDate);

    try {
      const plannedWorkout = {
        date: targetYYYYMMDD,
        sport: workoutData.type,
        title: workoutData.title,
        description: workoutData.title,
        target_rooka: workoutData.rookaPoints,
        duration: workoutData.duration,
        steps_json: JSON.stringify(workoutData.steps || []),
        details: workoutData.notes || '',
        source: 'user',
      };

      if (existingId) {
        await updateWorkout(existingId, plannedWorkout as any);
      } else {
        await addWorkout(plannedWorkout as any);
        track('workout_added', { sport: sportFamily(workoutData.type), how: 'manual' });
      }
      setIsAddModalOpen(false);
      setSelectedWorkoutForEdit(null);
      await refreshPlan();
    } catch (e) {
      console.error('Failed to save workout:', e);
    }
  };

  const handleDeleteWorkout = async (workoutId: string) => {
    try {
      await deleteWorkout(workoutId);
      await refreshPlan();
    } catch (e) {
      console.error('Failed to delete workout:', e);
    }
  };

  const handleInvitePartner = (workout: WorkoutItem) => {
    setWorkoutToInvite(workout);
    setIsInviteModalOpen(true);
  };

  const handleConfirmAdaptation = async (type: string) => {
    track('adapt_submitted');
    if (type === 'MOVE_ALL_ONE_DAY') {
      track('plan_shifted', { days: 1 });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      try {
        const todayStr = formatDateToYYYYMMDD(new Date());
        await pushForward(todayStr);
      } catch (err: any) {
        console.error('Failed to push forward:', err);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert(t('common.error', 'Error'), err?.message || t('survey.error', 'Something went wrong.'));
      }
    } else {
      let prompt = '';
      if (type === 'TIME_CRUNCH')
        prompt = t('planningExtra.adaptTimeCrunch');
      if (type === 'MOVE_INDOORS')
        prompt = t('planningExtra.adaptIndoors');
      if (type === 'CANCEL_COMPLETELY')
        prompt = t('planningExtra.adaptCancel');

      if (prompt) {
        sendMessage(prompt);
      }
    }
  };

  const handleSaveWeight = (newWeight: number) => {
    setRecordedWeight(newWeight);
  };

  const handleSendInjuryToCoach = (
    description: string,
    severity: number,
    bodyPartId?: string,
    bodyPartName?: string
  ) => {
    const areaPrefix = bodyPartName ? `[${bodyPartName}] ` : '';
    sendMessage(
      t('quickActions.niggleReportMessage', 'I have a niggle / injury to report: {area}{desc} (Severity: {sev}/10). Can you provide recovery advice?', {
        area: areaPrefix,
        desc: description,
        sev: severity,
      })
    );
    router.push('/coach');
  };

  const markFirstWorkoutSent = () => {
    if (!user?.id) return;
    AsyncStorage.setItem(getWeek1WorkoutDoneKey(user.id), '1')
      .then(() => DeviceEventEmitter.emit(WEEK1_SETUP_EVENT))
      .catch(() => {});
  };

  const handleSendWeekToDevices = async () => {
    if (allActiveWorkouts.length === 0 || isSyncing) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const result = await syncWorkouts(allActiveWorkouts);
    if (result.success) {
      markFirstWorkoutSent();
      setIsSyncedSuccess(true);
      setTimeout(() => setIsSyncedSuccess(false), 3500);
      Alert.alert(t('deviceSync.sentTitle'), result.message);
    } else {
      Alert.alert(t('deviceSync.sendFailedTitle'), result.message);
    }
  };

  /** Sends one session: a single workout, or both legs of a brick in one go. */
  const handleSendWorkouts = async (workouts: WorkoutItem[]): Promise<boolean> => {
    if (workouts.length === 0 || isSyncing || syncingWorkoutId) return false;
    setSyncingWorkoutId(workouts[0].id);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const result = await syncWorkouts(workouts);
      if (result.success) {
        setSyncedWorkoutIds((prev) => ({ ...prev, ...Object.fromEntries(workouts.map((w) => [w.id, true])) }));
        markFirstWorkoutSent();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        track('workout_sent_to_device', { target: user?.garmin_connected ? 'garmin' : user?.suunto_connected ? 'suunto' : user?.wahoo_connected ? 'wahoo' : 'apple_watch' });
        if (result.errors && result.errors.length > 0) {
          Alert.alert(t('deviceSync.sentTitle'), result.message);
        }
        return true;
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert(t('deviceSync.sendFailedTitle'), result.message);
        return false;
      }
    } finally {
      setSyncingWorkoutId(null);
    }
  };

  const handleSendSingleWorkout = (workout: WorkoutItem) => handleSendWorkouts([workout]);

  const handleSendToTrainerDay = async (workout: WorkoutItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const result = await sendWorkoutToTrainerDay(workout);
    if (result.success) {
      markFirstWorkoutSent();
      track('workout_sent_to_device', { target: 'trainerday' });
    }
    Alert.alert(result.success ? t('deviceSync.sentTitle') : t('deviceSync.sendFailedTitle'), result.message);
  };

  const goToPage = (index: number) => {
    Haptics.selectionAsync();
    setPage(index);
    pagerRef.current?.scrollTo({ x: index * SCREEN_WIDTH, animated: true });
  };

  const handlePagerScroll = RNAnimated.event([{ nativeEvent: { contentOffset: { x: pagerScrollX } } }], {
    useNativeDriver: false,
    listener: (e: any) => {
      const page = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
      if (page !== pageIndexRef.current && (page === 0 || page === 1)) setPage(page);
    },
  });

  // Opens one day in the Week page: `weekOffset` 0 is this week, 1 next week.
  const openDayInWeek = (dayIndex: number, weekOffset = 0) => {
    const targetWeek = shiftWeeks(getMonday(new Date()), weekOffset);
    dayYPositionsRef.current = {};
    pendingScrollIndexRef.current = dayIndex;
    if (targetWeek.getTime() !== weekStart.getTime()) {
      pendingSelectIndexRef.current = dayIndex;
      setWeekStart(targetWeek);
    } else {
      handleSelectDay(dayIndex);
    }
    goToPage(1);
  };

  const handleOpenTomorrow = () => {
    const idx = (tomorrowDate.getDay() + 6) % 7;
    // Sunday's tomorrow is next Monday.
    openDayInWeek(idx, idx === 0 ? 1 : 0);
  };

  const handleAskAdjust = () => {
    if (!SHOW_HOME_ASK_COACH) {
      // Without the Ask card on Home, the question goes to the coach straight away.
      sendMessage(t('home.adjustPrompt'));
      router.push('/coach');
      return;
    }
    setAskDraft(t('home.adjustPrompt'));
    setTimeout(() => askInputRef.current?.focus(), 50);
  };

  return (
    <View className="flex-1 bg-theme-bg" style={{ paddingTop: insets.top }}>
      {/* HEADER: title + Today/Week tabs (same switcher as Progress) */}
      <View className="bg-theme-bg px-4 pt-2 pb-2 z-20">
        {/* Same two lines on both pages, so the header keeps its height while swiping */}
        <ScreenHeaderTitleRow unreadCount={unreadCount} onCoachPress={() => router.push('/(tabs)/coach')}>
          <Text className="text-3xl font-extrabold text-theme-text tracking-tight" numberOfLines={1}>
            {pageIndex === 0 ? t('home.segmentToday') : t('home.segmentWeek')}
          </Text>
          {pageIndex === 0 ? (
            <View className="flex-row items-center gap-1.5 mt-0.5">
              <Text className="text-base font-bold text-theme-muted" numberOfLines={1}>
                {headerDate}
              </Text>
              {todayWeather?.tempMax ? (
                <>
                  <Text className="text-base font-bold text-theme-muted">·</Text>
                  <Ionicons name={(todayWeather.icon as any) || 'partly-sunny-outline'} size={15} color={theme.textSecondary} />
                  <Text className="text-base font-bold text-theme-muted">{todayWeather.tempMax}</Text>
                </>
              ) : null}
            </View>
          ) : (
            // The week on show, with its arrows, in the date's place.
            <View className="flex-row items-center gap-1 mt-0.5">
              <TouchableOpacity
                onPress={handlePrevWeek}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={t('dashboard.weekPrev', 'Previous week')}
                className="-ml-1"
              >
                <Ionicons name="chevron-back" size={18} color={theme.textSecondary} />
              </TouchableOpacity>
              <Text className="text-base font-bold text-theme-muted" numberOfLines={1}>
                {weekRangeLabel}
              </Text>
              <TouchableOpacity
                onPress={handleNextWeek}
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}
                accessibilityRole="button"
                accessibilityLabel={t('dashboard.weekNext', 'Next week')}
              >
                <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
              </TouchableOpacity>
              {!isCurrentWeek ? (
                <TouchableOpacity
                  onPress={() => {
                    Haptics.selectionAsync();
                    setWeekStart(getMonday(new Date()));
                  }}
                  hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
                  accessibilityRole="button"
                  className="ml-1.5 px-2.5 rounded-full bg-theme-accent/15"
                >
                  <Text className="text-sm font-bold text-theme-accent">{t('dashboard.thisWeek', 'This week')}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        </ScreenHeaderTitleRow>

        <PagerTabs
          tabs={[
            { key: 'today', label: t('home.segmentToday') },
            { key: 'week', label: t('home.segmentWeek') },
          ]}
          scrollX={pagerScrollX}
          pageWidth={SCREEN_WIDTH}
          onPressTab={goToPage}
        />
      </View>

      {/* SWIPE PAGER: Today | Week */}
      <PagerLockContext.Provider value={lockPagers}>
      <RNAnimated.ScrollView
        ref={pagerRef as any}
        horizontal
        pagingEnabled
        scrollEnabled={!isPagerLocked}
        showsHorizontalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        onScroll={handlePagerScroll}
        onMomentumScrollEnd={(e) => {
          const page = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
          if (page === 0 || page === 1) setPage(page);
        }}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        className="flex-1"
      >
        {/* PAGE 0: TODAY */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <KeyboardAwareScrollView
            className="flex-1"
            bottomOffset={72}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 8,
              paddingBottom: tabBarInset,
              gap: 16,
            }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onScrollBeginDrag={notifyScroll}
            onScrollEndDrag={notifyScrollEnd}
            onMomentumScrollEnd={notifyScrollEnd}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={handleRefresh}
                tintColor={theme.tint}
                colors={[theme.tint]}
                progressBackgroundColor={isDark ? '#1E293B' : '#FFFFFF'}
              />
            }
          >
            <TodayWeekStrip week={homeWeek} onPressDay={(idx) => openDayInWeek(idx)} />

            <HomeWeek1SetupCard
              hasAnyDevices={hasAnyDevices}
              isSyncingDevice={isSyncing}
              activityCount={activities.length}
              todayWorkouts={todayAgenda?.workouts || []}
              upcomingWeekWorkouts={upcomingHomeWorkouts}
              onSendToDevice={handleSendSingleWorkout}
              onOpenWorkout={(workout) => handleSelectWorkoutForEdit(workout, undefined, 'other')}
              onOpenWeekPlan={() => goToPage(1)}
            />

            {planLoading && plan.length === 0 ? (
              <TodaysPlanSkeleton />
            ) : (
              <TodayHeroCard
                today={todayAgenda}
                hasAnyDevices={hasAnyDevices}
                syncingWorkoutId={syncingWorkoutId}
                syncedWorkoutIds={syncedWorkoutIds}
                onSelectWorkout={(workout) => {
                  // The week-1 card points here for its "first workout" step, so opening it counts.
                  markFirstWorkoutSent();
                  handleSelectWorkoutForEdit(workout, undefined, 'today_card');
                }}
                onSelectActivity={(act) => router.push({ pathname: '/activity/[id]', params: { id: String(act.id) } })}
                onSendToDevice={handleSendWorkouts}
                onAdapt={openAdapt}
                onOpenDay={() => openDayInWeek((now.getDay() + 6) % 7)}
              />
            )}

            {/* The optional survey: how they found rooka, then first-week feedback. Gone once answered or closed. */}
            <HomeSurveyCard />

            {SHOW_HOME_ASK_COACH ? (
              <HomeAskCoachCard draft={askDraft} onChangeDraft={setAskDraft} inputRef={askInputRef} />
            ) : null}

            <TodayRecoverySection
              onAskAdjust={handleAskAdjust}
              onAskCoach={(question) => {
                sendMessage(question);
                router.push('/coach');
              }}
              onOpenReadiness={() => router.navigate('/(tabs)/physique')}
              isRestDay={!todayAgenda?.workouts.some((w) => String(w.type).toUpperCase() !== 'REST')}
            />

            <TodayUpcomingRows
              tomorrow={tomorrowAgenda}
              season={seasonData?.season || null}
              bodyGoal={seasonData?.bodyStatus || null}
              onOpenTomorrow={handleOpenTomorrow}
              onOpenGoal={() => router.navigate('/(tabs)/physique')}
            />

            <HomeStravaCard activityCount={activities.length} />

            {weatherForecast[todayYYYYMMDD] ? <WeatherAttribution attribution={weatherAttribution} /> : null}
          </KeyboardAwareScrollView>
        </View>

        {/* PAGE 1: WEEK */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <View className="bg-theme-bg px-4 pt-3 pb-2 z-10 gap-y-4">
          <TodayWeekStrip week={weeklyAgenda} selectedIndex={selectedDayIndex} onPressDay={handleSelectDay} />

          <WeekProgressSummary
            workouts={allActiveWorkouts}
            points={totalPoints}
            sendWeek={
              hasAnyDevices && totalPlannedCount > 0
                ? { onPress: handleSendWeekToDevices, loading: isSyncing, sent: isSyncedSuccess }
                : null
            }
          />

          {/* Standard (rule-based) week: invite the athlete to have the coach tailor it */}
          {weeklyAgenda.some((d) => d.workouts.some((w) => w.isTemplate)) && (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                router.push('/(tabs)/coach');
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              className="flex-row items-center gap-1.5 -mt-1 self-start bg-theme-accent/15 px-2.5 py-1 rounded-full"
            >
              <Text className="text-[11px] font-semibold text-theme-accent">
                {t('dashboard.templatePlanChip', 'Standard plan · Ask your coach to tailor it')}
              </Text>
              <Ionicons name="chevron-forward" size={12} color={theme.tint} />
            </TouchableOpacity>
          )}
          </View>

          <ScrollView
            ref={part3ScrollViewRef}
            className="flex-1"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 16,
              paddingBottom: tabBarInset,
              gap: 12,
            }}
            showsVerticalScrollIndicator={false}
            onScrollBeginDrag={notifyScroll}
            onScrollEndDrag={notifyScrollEnd}
            onMomentumScrollEnd={notifyScrollEnd}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={handleRefresh}
                tintColor={theme.tint}
                colors={[theme.tint]}
                progressBackgroundColor={isDark ? '#1E293B' : '#FFFFFF'}
              />
            }
          >
            {planLoading && plan.length === 0 ? (
              <Animated.View
                layout={LinearTransition.duration(200)}
                exiting={FadeOutUp.duration(150)}
                className="gap-y-3 pt-1"
              >
                <TodaysPlanSkeleton />
                <TodaysPlanSkeleton />
                <TodaysPlanSkeleton />
              </Animated.View>
            ) : (
              <>
              <TrainingMethodBanner />
              {weeklyAgenda.map((day, idx) => {
                if (isFoldedDay(idx) && !showEarlierDays) return null;
                return (
                <Animated.View
                  key={`${day.dayName}-${day.dateStr}`}
                  className="gap-y-3"
                  ref={(el: View | null) => {
                    dayCardRefs.current[idx] = el as any;
                  }}
                  layout={LinearTransition.duration(200)}
                  entering={FadeInDown.duration(200)}
                  exiting={FadeOutUp.duration(150)}
                  onLayout={(e) => {
                    const y = e.nativeEvent.layout.y;
                    dayYPositionsRef.current[idx] = y;
                    setDayYPositions((prev) => ({ ...prev, [idx]: y }));
                    if (pendingScrollIndexRef.current === idx) {
                      part3ScrollViewRef.current?.scrollTo({
                        y: Math.max(0, y - 8),
                        animated: true,
                      });
                    }
                  }}
                >
                  {idx === foldRowHostIdx ? (
                    <EarlierDaysToggle
                      days={weeklyAgenda.filter((_, i) => isFoldedDay(i))}
                      open={showEarlierDays}
                      onToggle={() => setEarlierOpenFor(showEarlierDays ? null : weekStart.getTime())}
                    />
                  ) : null}
                  {(() => {
                    const dayWeather = day.fullDate ? weatherForecast[day.fullDate] : undefined;
                    return (
                      <DetailedDayCard
                        day={day}
                        weatherTemp={dayWeather?.tempMax}
                        weatherIcon={dayWeather?.icon}
                        isExpanded={selectedDayIndex === idx}
                        onToggleExpand={() => handleSelectDay(idx)}
                        onAdaptPress={openAdapt}
                        onAddWorkout={(dayName, dateStr) => handleOpenAddModal(dayName, dateStr)}
                        onSelectWorkout={(workout, options) => handleSelectWorkoutForEdit(workout, options, 'agenda')}
                        onSelectActivity={(act) => router.push({ pathname: '/activity/[id]', params: { id: String(act.id) } })}
                        onDeleteWorkout={handleDeleteWorkout}
                        onInvitePartner={handleInvitePartner}
                        hasAnyDevices={hasAnyDevices}
                        syncingWorkoutId={syncingWorkoutId}
                        syncedWorkoutIds={syncedWorkoutIds}
                        onSendWorkoutToDevice={handleSendSingleWorkout}
                        hasTrainerDay={hasTrainerDay}
                        onSendWorkoutToTrainerDay={handleSendToTrainerDay}
                        canEdit={canEdit}
                        onUpgradePress={() => presentPaywall('planning')}
                        onAskCoachToAdd={handleAskCoachToAdd}
                        weekHasMissed={weekHasMissed}
                      />
                    );
                  })()}
                </Animated.View>
                );
              })}
              </>
            )}
            {Object.keys(weatherForecast).length > 0 ? <WeatherAttribution attribution={weatherAttribution} /> : null}
          </ScrollView>
        </View>
      </RNAnimated.ScrollView>
      </PagerLockContext.Provider>

      {/* Modals */}
      <PlannedWorkoutSheet
        visible={isWorkoutPageOpen}
        workout={workoutToRead}
        onClose={() => closeWorkoutPage()}
        onHidden={() => {
          const next = afterWorkoutPageRef.current;
          afterWorkoutPageRef.current = null;
          next?.();
        }}
        canEdit={canEdit}
        hasAnyDevices={hasAnyDevices}
        isSending={Boolean(workoutToRead && syncingWorkoutId === workoutToRead.id)}
        isSent={Boolean(workoutToRead && (workoutToRead.isSynced || syncedWorkoutIds[workoutToRead.id]))}
        onSendToDevice={handleSendSingleWorkout}
        onEdit={(workout) => closeWorkoutPage(() => openEditor(workout))}
        onInvite={(workout) => closeWorkoutPage(() => handleInvitePartner(workout))}
        onWhy={(workout) => closeWorkoutPage(() => setWhyWorkout(workout))}
        onOpenActivity={(act) => closeWorkoutPage(() => router.push({ pathname: '/activity/[id]', params: { id: String(act.id) } }))}
        onOpenZones={(subtab) => closeWorkoutPage(() => router.navigate({ pathname: '/(tabs)/profile', params: { subtab } }))}
      />
      <WhyThisWorkoutSheet
        visible={whyWorkout !== null}
        onClose={() => setWhyWorkout(null)}
        workout={whyWorkout}
        dayName={whyWorkout?.day || ''}
      />
      <AddWorkoutModal
        visible={isAddModalOpen}
        targetDayName={targetAddDay.dayName}
        targetDateStr={targetAddDay.dateStr}
        targetFullDate={targetAddDay.fullDate}
        initialWorkout={selectedWorkoutForEdit}
        onClose={() => {
          setIsAddModalOpen(false);
          setSelectedWorkoutForEdit(null);
        }}
        onSave={handleSaveWorkout}
        onDelete={handleDeleteWorkout}
      />
      <AdaptPlanModal
        visible={isAdaptModalOpen}
        onClose={() => setIsAdaptModalOpen(false)}
        onConfirmAdapt={handleConfirmAdaptation}
      />
      <LogWeightModal
        visible={isWeightModalOpen}
        previousWeight={recordedWeight}
        onClose={() => setIsWeightModalOpen(false)}
        onSaveWeight={handleSaveWeight}
      />
      <LogNiggleModal
        visible={isNiggleModalOpen}
        onClose={() => setIsNiggleModalOpen(false)}
        onSendToCoach={handleSendInjuryToCoach}
      />
      <LogActivityModal
        visible={isLogActivityOpen}
        onClose={() => setIsLogActivityOpen(false)}
      />
      <InvitePartnerModal
        visible={isInviteModalOpen}
        onClose={() => {
          setIsInviteModalOpen(false);
          setWorkoutToInvite(null);
        }}
        workout={workoutToInvite}
      />
    </View>
  );
}
