import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useTrackSubtab } from '../../services/analytics';
import { useTheme } from '@/hooks/use-theme';
import {
  View,
  ScrollView,
  TouchableOpacity,
  useWindowDimensions,
  Animated,
  DeviceEventEmitter,
  RefreshControl,
  useColorScheme,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';

import { Ionicons } from '@expo/vector-icons';
import { FeedSubTab } from '../../components/social/FeedSubTab';
import { LeaderboardSubTab } from '../../components/social/LeaderboardSubTab';
import { AddFriendsModal } from '../../components/social/AddFriendsModal';
import { useTabBar } from '../../context/TabBarContext';
import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { useSubscription } from '../../context/SubscriptionStore';
import { canAccessLeaderboard } from '../../utils/permissions';
import { socialApi } from '../../services/apiServices';
import { LeaderboardEntry } from '../../types/social';
import { ScreenHeaderTitleRow } from '../../components/ui/ScreenHeaderTitleRow';
import { PagerTabs } from '../../components/ui/PagerTabs';
import { useTabBarInset } from '../../hooks/useTabBarInset';

const TABS = ['feed', 'leaderboard'] as const;
type TabType = typeof TABS[number];

export default function SocialScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { width: SCREEN_WIDTH } = useWindowDimensions();
  const { notifyScroll, notifyScrollEnd } = useTabBar();
  const { t } = useLanguage();
  const { user } = useUser();
  const insets = useSafeAreaInsets();
  const bottomInset = useTabBarInset();

  const socialSegments = [
    { key: 'feed', label: t('social.feed', 'Feed') },
    { key: 'leaderboard', label: t('social.leaderboard', 'Leaderboard') },
  ];

  const horizontalScrollViewRef = useRef<ScrollView>(null);
  const [activeTab, setActiveTab] = useState<TabType>('feed');
  useTrackSubtab('social', activeTab);
  const scrollX = useRef(new Animated.Value(0)).current;

  // Leaderboard data
  const { isSubscribed } = useSubscription();
  const hasLeaderboardAccess = canAccessLeaderboard(user?.subscription_tier, isSubscribed);
  const [leaderboardLoading, setLeaderboardLoading] = useState<boolean>(true);
  const [rookaLeaderboard, setRookaLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [questLeaderboard, setQuestLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [stravaExcluded, setStravaExcluded] = useState(false);
  const [wahooExcluded, setWahooExcluded] = useState(false);

  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const fetchLeaderboard = useCallback(async () => {
    if (!hasLeaderboardAccess) {
      setLeaderboardLoading(false);
      return;
    }
    try {
      const res = await socialApi.getLeaderboard();
      if (res?.leaderboard && Array.isArray(res.leaderboard)) {
        setRookaLeaderboard(res.leaderboard.map((item, idx) => ({ ...item, rank: idx + 1 })));
      }
      if (res?.questLeaderboard && Array.isArray(res.questLeaderboard)) {
        setQuestLeaderboard(res.questLeaderboard.map((item, idx) => ({ ...item, rank: idx + 1 })));
      }
      setStravaExcluded(!!res?.strava_excluded);
      setWahooExcluded(!!res?.wahoo_excluded);
    } catch (err) {
      console.log('Leaderboard fetch error:', err);
    } finally {
      setLeaderboardLoading(false);
    }
  }, [hasLeaderboardAccess]);

  useEffect(() => {
    fetchLeaderboard();
  }, [fetchLeaderboard]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      DeviceEventEmitter.emit('refreshSocialFeed');
      await fetchLeaderboard();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.warn('Social pull to refresh error:', err);
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchLeaderboard]);

  // Modal State (Add Friends is a creation/search modal sheet)
  const [addFriendsModalVisible, setAddFriendsModalVisible] = useState<boolean>(false);

  // Push Navigation Drill-Downs (WWDC22 Guidance: slide-in push transitions for browsing)
  const handleOpenActivity = (id: string | number) => {
    Haptics.selectionAsync();
    router.push({ pathname: '/activity/[id]', params: { id: String(id) } });
  };

  const handleOpenAthleteProfile = (userId: number | string) => {
    Haptics.selectionAsync();
    router.push({ pathname: '/athlete/[id]', params: { id: String(userId) } });
  };

  const handleTabPress = (tabKey: TabType) => {
    Haptics.selectionAsync();
    setActiveTab(tabKey);
    const targetIndex = TABS.indexOf(tabKey);

    if (targetIndex !== -1 && horizontalScrollViewRef.current) {
      horizontalScrollViewRef.current.scrollTo({
        x: targetIndex * SCREEN_WIDTH,
        animated: true,
      });
    }
  };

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

  return (
    <View className="flex-1 bg-theme-bg" style={{ paddingTop: insets.top }}>
      {/* HEADER WITH TITLE AND 2-SEGMENT SUB-TAB SWITCHER */}
      <View className="px-5 pt-3 pb-2 bg-theme-bg">
        <ScreenHeaderTitleRow
          title={t('tabs.social', 'Social')}
          rightElement={
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                setAddFriendsModalVisible(true);
              }}
              activeOpacity={0.7}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              className="p-1.5 items-center justify-center mr-0.5"
            >
              <Ionicons name="person-add-outline" size={20} color={theme.tint} />
            </TouchableOpacity>
          }
        />

        {/* 2-SEGMENT SUB-TAB SWITCHER */}
        <PagerTabs
          className="mt-1"
          tabs={socialSegments}
          scrollX={scrollX}
          pageWidth={SCREEN_WIDTH}
          onPressTab={(i) => handleTabPress(TABS[i])}
        />
      </View>

      {/* SWIPABLE HORIZONTAL PAGER VIEW */}
      <Animated.ScrollView
        ref={horizontalScrollViewRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        onScroll={handleHorizontalScroll}
        scrollEventThrottle={16}
        className="flex-1"
      >
        {/* PAGE 0: FEED */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <ScrollView
            className="flex-1 px-5 pt-2"
            contentContainerStyle={{ paddingBottom: bottomInset }}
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
            <FeedSubTab
              onOpenActivityModal={handleOpenActivity}
              onOpenAthleteProfile={handleOpenAthleteProfile}
              onOpenAddFriends={() => {
                Haptics.selectionAsync();
                setAddFriendsModalVisible(true);
              }}
            />
          </ScrollView>
        </View>

        {/* PAGE 1: LEADERBOARD */}
        <View style={{ width: SCREEN_WIDTH }} className="flex-1">
          <ScrollView
            className="flex-1 px-5 pt-2"
            contentContainerStyle={{ paddingBottom: bottomInset }}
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
            <LeaderboardSubTab
              loading={leaderboardLoading}
              rookaLeaderboard={rookaLeaderboard}
              questLeaderboard={questLeaderboard}
              stravaExcluded={stravaExcluded}
              wahooExcluded={wahooExcluded}
              hasAccess={hasLeaderboardAccess}
              onOpenAthleteProfile={handleOpenAthleteProfile}
              onOpenAddFriends={() => {
                Haptics.selectionAsync();
                setAddFriendsModalVisible(true);
              }}
              showSwitcher={true}
            />
          </ScrollView>
        </View>
      </Animated.ScrollView>

      {/* ADD / SEARCH FRIENDS MODAL (Action sheet for finding connections) */}
      <AddFriendsModal
        visible={addFriendsModalVisible}
        onClose={() => setAddFriendsModalVisible(false)}
        onOpenAthleteProfile={handleOpenAthleteProfile}
      />
    </View>
  );
}
