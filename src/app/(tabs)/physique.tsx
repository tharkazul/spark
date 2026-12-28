import React, { useState, useRef, useCallback } from 'react';
import { useTrackSubtab } from '../../services/analytics';
import {
  ScrollView,
  View,
  Text,
  useWindowDimensions,
  NativeSyntheticEvent,
  NativeScrollEvent,
  Animated,
  RefreshControl,
  useColorScheme,
  DeviceEventEmitter,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useNavigation } from 'expo-router/react-navigation';

import { GoalSubTab } from '../../components/goal/GoalSubTab';
import { FitnessSubTab } from '../../components/progress/FitnessSubTab';
import { BodySubTab } from '../../components/progress/BodySubTab';
import { MyLogSubTab } from '../../components/social/MyLogSubTab';
import { NutritionTab } from '../../components/progress/NutritionTab';
import { BottomSheetModal, BottomSheetHeader } from '../../components/ui/BottomSheetModal';
import { ScreenHeaderTitleRow } from '../../components/ui/ScreenHeaderTitleRow';
import { PagerTabs } from '../../components/ui/PagerTabs';

import { useTabBar } from '../../context/TabBarContext';
import { useTabBarInset } from '../../hooks/useTabBarInset';
import { useLanguage } from '../../context/LanguageContext';
import { PagerLockContext } from '../../context/PagerLockContext';
import { useTheme } from '@/hooks/use-theme';

import { useActivities } from '../../context/ActivityStore';
import { useSeason } from '../../context/SeasonStore';
import { usePhysique } from '../../context/PhysiqueStore';
import { useHealth } from '../../context/HealthStore';
import { useUser } from '../../context/UserStore';
import { usePlan } from '../../context/PlanStore';
import { useGamification } from '../../context/GamificationStore';
import { garminTakesWorkouts } from '../../hooks/useConnectedDevices';

const TABS = ['overview', 'fitness', 'body', 'history'] as const;
type TabType = typeof TABS[number];

export default function ProgressScreen() {
  const router = useRouter();
  const { t } = useLanguage();
  const theme = useTheme();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { width: SCREEN_WIDTH } = useWindowDimensions();
  const { notifyScroll, notifyScrollEnd } = useTabBar();
  const tabBarInset = useTabBarInset();
  const insets = useSafeAreaInsets();

  const { user, refreshUser } = useUser();
  const { refreshActivities, syncGarmin } = useActivities();
  const { refresh: refreshSeason } = useSeason();
  const { refreshPhysique } = usePhysique();
  const { refreshNiggles } = useHealth();
  const { refreshPlan } = usePlan();
  const { refreshGamification } = useGamification();

  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    try {
      const tasks: Promise<any>[] = [
        refreshActivities(),
        refreshSeason(),
        refreshPhysique(),
        refreshNiggles(),
      ];

      if (refreshPlan) tasks.push(refreshPlan());
      if (refreshUser) tasks.push(refreshUser());
      if (refreshGamification) tasks.push(refreshGamification());

      if (garminTakesWorkouts(user)) {
        tasks.push(syncGarmin().catch(() => {}));
      }
      // Strava is not asked here: its webhook brings new activities to the server, and
      // refreshActivities reads them there (Strava doesn't allow polling).

      DeviceEventEmitter.emit('refreshProgress');

      await Promise.allSettled(tasks);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.warn('[ProgressScreen] Pull-to-refresh failed:', err);
    } finally {
      setIsRefreshing(false);
    }
  }, [
    refreshActivities,
    refreshSeason,
    refreshPhysique,
    refreshNiggles,
    refreshPlan,
    refreshUser,
    refreshGamification,
    syncGarmin,
    user,
  ]);

  const progressSegments = [
    { key: 'overview', label: t('goal.tabLabel') },
    { key: 'fitness', label: t('progress.fitness', 'Fitness') },
    { key: 'body', label: t('progress.body', 'Body') },
    { key: 'history', label: t('progress.activities', 'Activities') },
  ];

  const horizontalScrollViewRef = useRef<ScrollView>(null);
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  useTrackSubtab('progress', activeTab);
  const scrollX = useRef(new Animated.Value(0)).current;
  const handleHorizontalScroll = Animated.event(
    [{ nativeEvent: { contentOffset: { x: scrollX } } }],
    {
      useNativeDriver: false,
      listener: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const offsetX = event.nativeEvent.contentOffset.x;
        const pageIndex = Math.round(offsetX / SCREEN_WIDTH);
        const newTab = TABS[pageIndex];
        if (newTab && newTab !== activeTab) {
          setActiveTab(newTab);
        }
      },
    }
  );

  const [isNutritionModalOpen, setIsNutritionModalOpen] = useState(false);
  const [isPagerLocked, setIsPagerLocked] = useState(false);
  const navigation = useNavigation();
  const lockPagers = useCallback(
    (locked: boolean) => {
      setIsPagerLocked(locked);
      navigation.setOptions({ swipeEnabled: !locked } as any);
    },
    [navigation]
  );

  const handleOpenActivity = (id: string | number) => {
    Haptics.selectionAsync();
    router.push({ pathname: '/activity/[id]', params: { id: String(id) } });
  };

  const handleTabPress = (tabId: TabType) => {
    Haptics.selectionAsync();
    setActiveTab(tabId);

    const index = TABS.indexOf(tabId);
    if (index !== -1 && horizontalScrollViewRef.current) {
      horizontalScrollViewRef.current.scrollTo({
        x: index * SCREEN_WIDTH,
        animated: true,
      });
    }
  };

  return (
    <View className="flex-1 bg-theme-bg" style={{ paddingTop: insets.top }}>
      {/* TOP HEADER MATCHING DASHBOARD EXACT POSITIONING */}
      <View className="px-5 pt-3 pb-2 bg-theme-bg">
        <ScreenHeaderTitleRow title={t('tabs.progress', 'Progress')} />

        
        {/* 4-SEGMENT SUB-TAB SWITCHER (D-03) */}
        <PagerTabs
          className="mt-1"
          tabs={progressSegments}
          scrollX={scrollX}
          pageWidth={SCREEN_WIDTH}
          onPressTab={(i) => handleTabPress(TABS[i])}
        />
      </View>

      {/* SWIPABLE HORIZONTAL PAGER VIEW */}
      <PagerLockContext.Provider value={lockPagers}>
      <Animated.ScrollView
        keyboardShouldPersistTaps="handled"
        ref={horizontalScrollViewRef}
        horizontal
        pagingEnabled
        scrollEnabled={!isPagerLocked}
        showsHorizontalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        onScroll={handleHorizontalScroll}
        scrollEventThrottle={16}
        className="flex-1"
      >
        {/* PAGE 0: OVERVIEW */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <ScrollView
            keyboardShouldPersistTaps="handled"
            className="flex-1 px-5 pt-2"
            contentContainerStyle={{ paddingBottom: tabBarInset }}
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
            <GoalSubTab />
          </ScrollView>
        </View>

        {/* PAGE 1: FITNESS (PMC METRICS) */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <ScrollView
            className="flex-1 px-5 pt-2"
            contentContainerStyle={{ paddingBottom: tabBarInset }}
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
            <FitnessSubTab />
          </ScrollView>
        </View>

        {/* PAGE 2: BODY (HEALTH, NIGGLES, SLEEP, VITALS, CYCLE) */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <ScrollView
            className="flex-1 px-5 pt-2"
            contentContainerStyle={{ paddingBottom: tabBarInset }}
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
            <BodySubTab onOpenNutrition={() => setIsNutritionModalOpen(true)} />
          </ScrollView>
        </View>

        {/* PAGE 3: HISTORY (MY LOG ACTIVITY FEED) */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <ScrollView
            className="flex-1 px-5 pt-2"
            contentContainerStyle={{ paddingBottom: tabBarInset }}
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
            <MyLogSubTab onOpenActivityModal={handleOpenActivity} />
          </ScrollView>
        </View>
      </Animated.ScrollView>
      </PagerLockContext.Provider>

      {/* NUTRITION MODAL SHEET */}
      <BottomSheetModal
        visible={isNutritionModalOpen}
        onClose={() => setIsNutritionModalOpen(false)}
        showHandle
        header={
          <View className="flex-row items-center justify-between pb-3 border-b border-theme-border/40 mb-3">
            <Text className="text-base font-extrabold text-theme-text">{t('progress.fuelingNutrition', 'Daily Fueling & Nutrition')}</Text>
          </View>
        }
      >
        <View className="max-h-[80vh] pb-6">
          <ScrollView showsVerticalScrollIndicator={false}>
            {isNutritionModalOpen && <NutritionTab />}
          </ScrollView>
        </View>
      </BottomSheetModal>
    </View>
  );
}
