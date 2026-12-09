import { useTheme } from '@/hooks/use-theme';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import { track } from '../../services/analytics';
import { Image } from 'expo-image';
import { ActivityIndicator, Alert, DeviceEventEmitter, Platform, Switch, Text, TouchableOpacity, View } from 'react-native';
import { useActivities } from '../../context/ActivityStore';
import { usePlan } from '../../context/PlanStore';
import { useUser } from '../../context/UserStore';
import { useSubscription } from '../../context/SubscriptionStore';
import { useLanguage } from '../../context/LanguageContext';
import { integrationsApi, StravaShareFlags } from '../../services/apiServices';
import { canHideRookaLink } from '../../utils/permissions';
import { LIVE_COACHING_ENABLED } from '../../constants/features';
import { Card } from '../ui/Card';
import { LiveCoachingCard } from './LiveCoachingCard';
import { SportMedallion } from '../ui/SportMedallion';

interface ConnectionsTabProps {
  onConnectGarmin: () => void;
  onDisconnectGarmin: () => void;
  garminLoading?: boolean;
  onConnectStrava: () => void;
  onDisconnectStrava: () => void;
  stravaLoading?: boolean;
  onConnectSuunto: () => void;
  onDisconnectSuunto: () => void;
  suuntoLoading?: boolean;
  onConnectTrainerDay: () => void;
  onDisconnectTrainerDay: () => void;
  trainerDayLoading?: boolean;
}

// rooka's sport buckets, matching STRAVA_SHARE_SPORTS on the server. Strava's
// own sport_type list is much longer; the server collapses it onto these, with
// 'Other' catching walks, yoga, rowing and anything else outside the first four.
export type SportType = 'Run' | 'Bike' | 'Swim' | 'Strength' | 'Other';

const ALL_ON: StravaShareFlags = {
  shareName: true,
  shareScore: true,
  shareStructure: true,
  shareLink: true,
};

const DEFAULT_TOGGLES: Record<SportType, StravaShareFlags> = {
  Run: { ...ALL_ON },
  Bike: { ...ALL_ON },
  Swim: { ...ALL_ON },
  Strength: { ...ALL_ON },
  Other: { ...ALL_ON },
};

const SPORT_OPTIONS: { id: SportType; label: string }[] = [
  { id: 'Run', label: 'Run' },
  { id: 'Bike', label: 'Cycle' },
  { id: 'Swim', label: 'Swim' },
  { id: 'Strength', label: 'Strength' },
  { id: 'Other', label: 'Other' },
];

// `shareStructure` has no toggle: the server makes it follow `shareScore`, so
// switching the score off also keeps the planned steps out of the description.
const TOGGLE_ROWS: { key: keyof StravaShareFlags }[] = [
  { key: 'shareScore' },
  { key: 'shareName' },
  { key: 'shareLink' },
];

export const ConnectionsTab: React.FC<ConnectionsTabProps> = ({
  onConnectGarmin,
  onDisconnectGarmin,
  garminLoading = false,
  onConnectStrava,
  onDisconnectStrava,
  stravaLoading = false,
  onConnectSuunto,
  onDisconnectSuunto,
  suuntoLoading = false,
  onConnectTrainerDay,
  onDisconnectTrainerDay,
  trainerDayLoading = false,
}) => {
  const theme = useTheme();
  const { user } = useUser();
  const { presentPaywall } = useSubscription();
  const { plan } = usePlan();
  const { t, language } = useLanguage();
  const { syncStrava, syncSuunto, refreshActivities } = useActivities();

  const getSportOptionLabel = (id: SportType) => {
    if (id === 'Run') return t('sports.run');
    if (id === 'Bike') return t('sports.bike');
    if (id === 'Swim') return t('sports.swim');
    if (id === 'Strength') return t('sports.strength');
    if (id === 'Other') return t('sports.other');
    return id;
  };

  const getToggleRowTitle = (key: keyof StravaShareFlags) => {
    if (key === 'shareScore') return t('connections.includeRookaScore');
    if (key === 'shareName') return t('connections.postWorkoutSummary');
    if (key === 'shareLink') return t('connections.showRookaLink');
    return '';
  };

  const isGarminConnected = !!user?.garmin_connected;
  const isStravaConnected = !!user?.strava_connected;
  const isSuuntoConnected = !!user?.suunto_connected;
  const isTrainerDayConnected = !!user?.trainerday_connected;
  const trainerDayNeedsPro = isTrainerDayConnected && user?.trainerday_pro === false;

  const [stravaSyncing, setStravaSyncing] = useState(false);
  const [appleSyncing, setAppleSyncing] = useState(false);
  const [isHealthKitConnected, setIsHealthKitConnected] = useState(false);
  const [isWatchConnected, setIsWatchConnected] = useState(false);
  // What iOS has scheduled for rooka on the Watch; read when the Apple card opens.
  const [watchSummary, setWatchSummary] = useState<{ count: number; next: Date | null } | null>(null);
  const [appleSupported, setAppleSupported] = useState(false);
  const [showHealthPrefs, setShowHealthPrefs] = useState(false);
  const [showAppleManage, setShowAppleManage] = useState(false);
  const [showStravaManage, setShowStravaManage] = useState(false);
  const [showSuuntoManage, setShowSuuntoManage] = useState(false);
  const [suuntoSyncing, setSuuntoSyncing] = useState(false);
  const [showTrainerDayManage, setShowTrainerDayManage] = useState(false);
  const [showGarminManage, setShowGarminManage] = useState(false);
  const [healthPrefs, setHealthPrefs] = useState<any>({
    syncSleep: true,
    syncHeartRate: true,
    syncHrv: true,
    syncStepsCalories: true,
    syncBodyMass: true,
    syncVo2Max: true,
    syncWorkouts: true,
  });

  // Strava Automation Toggles per sport type
  const [selectedSport, setSelectedSport] = useState<SportType>('Run');
  const [sportToggles, setSportToggles] = useState<Record<SportType, StravaShareFlags>>(DEFAULT_TOGGLES);
  const [togglesLoading, setTogglesLoading] = useState(true);
  // The server is the authority here; this is the optimistic local view of it.
  const [linkIsOptional, setLinkIsOptional] = useState(canHideRookaLink(user?.subscription_tier));

  const [lastAppleSync, setLastAppleSync] = useState<string | null>(null);

  // iOS is the authority on whether rooka may schedule workouts & read health data
  useEffect(() => {
    let cancelled = false;
    const {
      isWorkoutKitSupported,
      getWorkoutKitAuthorizationStatus,
      getLastAppleHealthSyncTime,
      getAppleHealthPreferences,
      isHealthKitAvailable,
      isAppleHealthConnected,
    } = require('../../services/appleHealthService');

    setAppleSupported(isWorkoutKitSupported() || isHealthKitAvailable());
    getWorkoutKitAuthorizationStatus().then((status: string) => {
      if (!cancelled) setIsWatchConnected(status === 'authorized');
    });
    getLastAppleHealthSyncTime().then((time: string | null) => {
      if (!cancelled && time) setLastAppleSync(time);
    });
    // Connected = the athlete went through Apple's permission sheet, not "a sync once ran".
    isAppleHealthConnected().then((connected: boolean) => {
      if (!cancelled) setIsHealthKitConnected(connected);
    });
    getAppleHealthPreferences().then((prefs: any) => {
      if (!cancelled && prefs) setHealthPrefs(prefs);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleConnectAppleHealth = async () => {
    try {
      const {
        requestFullHealthKitPermissions,
        isHealthKitAvailable,
      } = require('../../services/appleHealthService');

      if (Platform.OS !== 'ios') {
        Alert.alert(t('healthConnect.notSupportedTitle'), t('healthConnect.healthIosOnly'));
        return;
      }

      if (!isHealthKitAvailable()) {
        Alert.alert(t('healthConnect.unavailableTitle'), t('healthConnect.healthUnavailable'));
        return;
      }

      track('integration_connect_started', { service: 'apple_health' });
      const healthKitGranted = await requestFullHealthKitPermissions(healthPrefs);
      setIsHealthKitConnected(healthKitGranted);
      track(healthKitGranted ? 'integration_connected' : 'integration_failed', { service: 'apple_health' });

      if (healthKitGranted) {
        // Sync straight away, so the athlete sees what rooka can actually read.
        await handleSyncAppleHealth();
      } else {
        Alert.alert(
          t('healthConnect.permissionsNoteTitle'),
          t('healthConnect.permissionsNoteBody')
        );
      }
    } catch (err: any) {
      console.error('Apple Health connect error:', err);
      Alert.alert(t('common.error'), err?.message || t('healthConnect.healthPermissionFailed'));
    }
  };

  const handleConnectAppleWatch = async () => {
    try {
      const {
        requestWorkoutKitAuthorization,
        isWorkoutKitSupported,
        syncUpcomingWorkoutsToAppleWatch,
      } = require('../../services/appleHealthService');

      if (Platform.OS !== 'ios') {
        Alert.alert(t('healthConnect.notSupportedTitle'), t('healthConnect.watchIosOnly'));
        return;
      }

      if (!isWorkoutKitSupported()) {
        Alert.alert(
          t('healthConnect.ios17Title'),
          t('healthConnect.ios17Body')
        );
        return;
      }

      const status = await requestWorkoutKitAuthorization();
      const connected = status === 'authorized';
      setIsWatchConnected(connected);
      // Home and Planning decide from this whether to show the send-to-watch buttons.
      DeviceEventEmitter.emit('connectedDevicesChanged');

      if (connected) {
        let watchPushNote = '';
        if (Array.isArray(plan) && plan.length > 0 && typeof syncUpcomingWorkoutsToAppleWatch === 'function') {
          const watchRes = await syncUpcomingWorkoutsToAppleWatch(plan as any);
          if (watchRes.syncedCount > 0) {
            watchPushNote = `\n\n${t('healthConnect.watchPushedUpcoming', { count: watchRes.syncedCount })}`;
          }
        }
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert(
          t('healthConnect.watchConnectedTitle'),
          `${t('healthConnect.watchConnectedBody')}${watchPushNote}`
        );
      } else {
        Alert.alert(
          t('healthConnect.permissionsRequiredTitle'),
          t('healthConnect.permissionsRequiredBody')
        );
      }
    } catch (err: any) {
      console.error('Apple Watch connect error:', err);
      Alert.alert(t('common.error'), err?.message || t('healthConnect.watchAuthFailed'));
    }
  };

  const handleToggleHealthPref = async (key: string, value: boolean) => {
    const { saveAppleHealthPreferences, requestFullHealthKitPermissions } = require('../../services/appleHealthService');
    const updated = { ...healthPrefs, [key]: value };
    setHealthPrefs(updated);
    Haptics.selectionAsync();
    await saveAppleHealthPreferences(updated);
    // A type switched on here may never have been asked for; iOS only shows the new ones.
    if (value) await requestFullHealthKitPermissions(updated);
  };

  const handleSyncAppleHealth = async () => {
    setAppleSyncing(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const {
        syncAppleHealthData,
        requestFullHealthKitPermissions,
        getWorkoutKitAuthorizationStatus,
        syncUpcomingWorkoutsToAppleWatch,
      } = require('../../services/appleHealthService');
      // Asks only for data types iOS hasn't asked about yet; otherwise returns at once.
      await requestFullHealthKitPermissions(healthPrefs);
      const res = await syncAppleHealthData(7);

      // If Apple Watch (WorkoutKit) is authorized, also push upcoming planned workouts to the watch
      let watchPushCount = 0;
      try {
        const wkStatus = await getWorkoutKitAuthorizationStatus();
        if (wkStatus === 'authorized' && Array.isArray(plan) && plan.length > 0 && typeof syncUpcomingWorkoutsToAppleWatch === 'function') {
          const watchRes = await syncUpcomingWorkoutsToAppleWatch(plan as any);
          watchPushCount = watchRes.syncedCount || 0;
        }
      } catch (watchErr) {
        console.warn('Apple Watch workout push during health sync failed:', watchErr);
      }

      if (res.success) {
        setLastAppleSync(res.lastSyncDate || new Date().toISOString());
        await refreshActivities();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        const f = res.found;
        const nothing = f && !f.sleep && !f.steps && !f.hrv && !f.restingHr && !f.weight && !f.workouts;
        const baseMsg = nothing
          ? t('healthConnect.syncFoundNothing')
          : f
          ? t('healthConnect.syncFound', { sleep: f.sleep, steps: f.steps, hrv: f.hrv, workouts: f.workouts })
          : res.message;
        const watchMsg = watchPushCount > 0
          ? `\n\n${watchPushCount} planned workout${watchPushCount === 1 ? '' : 's'} sent to Apple Watch.`
          : '';
        Alert.alert(
          t('healthConnect.syncedTitle'),
          `${baseMsg}${watchMsg}`
        );
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert(t('healthConnect.syncIncompleteTitle'), res.message || t('healthConnect.syncIncompleteBody'));
      }
    } catch (err: any) {
      console.error('Apple Health sync error:', err);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t('integrationMsgs.syncErrorTitle'), err?.message || t('healthConnect.syncFailed'));
    } finally {
      setAppleSyncing(false);
    }
  };

  // These used to live in AsyncStorage only, under different names, so nothing
  // the athlete set here ever reached the captions the server writes.
  useEffect(() => {
    let cancelled = false;
    integrationsApi
      .getStravaShareSettings()
      .then((res) => {
        if (cancelled) return;
        setSportToggles((prev) => {
          const next = { ...prev };
          for (const sport of SPORT_OPTIONS) {
            const fromServer = res.shareSettings?.[sport.id];
            if (fromServer) next[sport.id] = { ...ALL_ON, ...fromServer };
          }
          return next;
        });
        setLinkIsOptional(!!res.linkIsOptional);
      })
      .catch((err) => {
        console.log('Strava share settings load failed:', err?.message || err);
      })
      .finally(() => {
        if (!cancelled) setTogglesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggleChange = (toggleKey: keyof StravaShareFlags, value: boolean) => {
    if (toggleKey === 'shareLink' && !linkIsOptional) return;

    const previous = sportToggles;
    const updated = {
      ...previous,
      [selectedSport]: { ...previous[selectedSport], [toggleKey]: value },
    };
    setSportToggles(updated);
    Haptics.selectionAsync();

    integrationsApi.saveStravaShareSettings(updated).catch((err) => {
      // Put the switch back rather than leaving the UI claiming a setting the
      // server never accepted.
      console.log('Strava share settings save failed:', err?.message || err);
      setSportToggles(previous);
      Alert.alert(t('healthConnect.couldNotSave'), t('healthConnect.stravaCaptionNotSaved'));
    });
  };

  const handleSyncStrava = async () => {
    setStravaSyncing(true);
    try {
      await syncStrava();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err: any) {
      console.error('Strava sync error:', err);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t('healthConnect.stravaSyncFailedTitle'), err?.message || t('healthConnect.stravaSyncFailedBody'));
    } finally {
      setStravaSyncing(false);
    }
  };

  const handleSyncSuunto = async () => {
    setSuuntoSyncing(true);
    try {
      await syncSuunto();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err: any) {
      console.error('Suunto sync error:', err);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t('healthConnect.suuntoSyncFailedTitle'), err?.message || t('healthConnect.suuntoSyncFailedBody'));
    } finally {
      setSuuntoSyncing(false);
    }
  };

  const currentToggles = sportToggles[selectedSport] || DEFAULT_TOGGLES[selectedSport];

  return (
    <View className="gap-y-4">
      {/* 1. APPLE HEALTH & WORKOUTKIT INTEGRATION (iOS only) */}
      {appleSupported && (
      <Card className="p-4">
        <View className="flex-row justify-between items-center">
          <View className="flex-row items-center gap-3 flex-1 mr-2">
            <View className="w-10 h-10 rounded-xl bg-rose-500/10 items-center justify-center">
              <Ionicons name="logo-apple" size={20} color="#FF2D55" />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-bold text-theme-text">{t('connections.appleHealthAndWatch')}</Text>
              <Text className="text-xs text-theme-muted mt-0.5">
                {isHealthKitConnected
                  ? `${t('connections.connected', 'Connected')} · ${isWatchConnected ? t('connections.watchReadyBadge', 'Watch Ready') : t('connections.watchOffBadge', 'Watch Off')}`
                  : t('connections.disconnected', 'Not connected')}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync();
              if (isHealthKitConnected) {
                setShowAppleManage((prev) => !prev);
              } else {
                handleConnectAppleHealth();
              }
            }}
            className={`px-3 py-1.5 rounded-lg border ${
              isHealthKitConnected
                ? 'bg-theme-bg border-theme-border'
                : 'bg-theme-accent/10 border-theme-accent/30'
            }`}
          >
            <Text
              className={`text-xs font-bold ${
                isHealthKitConnected ? 'text-theme-text' : 'text-theme-accent'
              }`}
            >
              {isHealthKitConnected ? (showAppleManage ? t('common.done', 'Done') : t('common.manage', 'Manage')) : t('common.connect', 'Connect')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Expandable Manage Area */}
        <WatchSummaryLoader
          active={showAppleManage && isWatchConnected}
          onLoad={setWatchSummary}
        />
        {showAppleManage && isHealthKitConnected && (
          <View className="mt-3 pt-3 border-t border-theme-border/50 gap-y-3">
            <Text className="text-xs text-theme-muted leading-relaxed">
              {t('connections.appleHealthDesc')}
            </Text>

            {lastAppleSync && (
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="time-outline" size={12} color={theme.textSecondary} />
                <Text className="text-[11px] text-theme-muted">
                  {t('connections.lastSynced', { time: new Date(lastAppleSync).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' }) })}
                </Text>
              </View>
            )}

            {isWatchConnected && watchSummary && (
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="watch-outline" size={12} color={theme.textSecondary} />
                <Text className="text-[11px] text-theme-muted">
                  {watchSummary.count === 0
                    ? t('connections.watchScheduledNone')
                    : watchSummary.next
                    ? t('connections.watchScheduled', {
                        count: watchSummary.count,
                        next: watchSummary.next.toLocaleDateString(language, { weekday: 'short', day: 'numeric', month: 'short' }),
                      })
                    : t('connections.watchScheduledNoDate', { count: watchSummary.count })}
                </Text>
              </View>
            )}

            <View className="flex-row gap-2">
              <TouchableOpacity
                onPress={handleConnectAppleWatch}
                className="flex-1 py-2 px-3 rounded-lg bg-theme-bg border border-theme-border flex-row items-center justify-center"
              >
                <Ionicons name={isWatchConnected ? 'checkmark-circle' : 'watch-outline'} size={14} color={isWatchConnected ? '#10B981' : theme.tint} />
                <Text className="text-xs font-bold text-theme-text ml-1.5">
                  {isWatchConnected ? t('connections.watchReady') : t('connections.connectWatch')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleSyncAppleHealth}
                disabled={appleSyncing}
                className="flex-1 py-2 px-3 rounded-lg bg-theme-accent-strong flex-row items-center justify-center"
              >
                {appleSyncing ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="sync-outline" size={14} color="#FFFFFF" />
                    <Text className="text-xs font-bold text-white ml-1.5">{t('connections.syncHealthNow')}</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {/* Granular Sharing Preferences Accordion */}
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                setShowHealthPrefs((prev) => !prev);
              }}
              className="flex-row items-center justify-between py-1.5"
            >
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="options-outline" size={13} color={theme.textSecondary} />
                <Text className="text-xs font-bold text-theme-muted">{t('connections.dataSharingPreferences')}</Text>
              </View>
              <Ionicons
                name={showHealthPrefs ? 'chevron-up-outline' : 'chevron-down-outline'}
                size={13}
                color={theme.textSecondary}
              />
            </TouchableOpacity>

            {showHealthPrefs && (
              <View className="gap-y-2 pt-1 bg-theme-bg/50 p-2.5 rounded-xl border border-theme-border/40">
                {[
                  { key: 'syncSleep', label: t('connections.sleepAnalysis'), icon: 'moon-outline' },
                  { key: 'syncHeartRate', label: t('connections.heartRateResting'), icon: 'heart-outline' },
                  { key: 'syncHrv', label: t('connections.hrv'), icon: 'flash-outline' },
                  { key: 'syncStepsCalories', label: t('connections.stepsActiveEnergy'), icon: 'flame-outline' },
                  { key: 'syncBodyMass', label: t('connections.bodyMassFat'), icon: 'scale-outline' },
                  { key: 'syncVo2Max', label: t('connections.vo2Max'), icon: 'speedometer-outline' },
                  { key: 'syncWorkouts', label: t('connections.completedWorkouts'), icon: 'fitness-outline' },
                ].map((metric) => (
                  <View
                    key={metric.key}
                    className="flex-row items-center justify-between py-1 border-b border-theme-border/20"
                  >
                    <View className="flex-row items-center gap-2">
                      <Ionicons name={metric.icon as any} size={14} color={theme.textSecondary} />
                      <Text className="text-xs text-theme-text font-medium">{metric.label}</Text>
                    </View>
                    <Switch
                      value={!!healthPrefs[metric.key]}
                      onValueChange={(val) => handleToggleHealthPref(metric.key, val)}
                      trackColor={{ false: theme.border, true: theme.accentStrong }}
                      ios_backgroundColor={theme.border}
                    />
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
      </Card>
      )}

      {/* 2. GARMIN: Garmin's official connection, through Garmin's own consent page.
          Garmin's brand rules ask for the full "Garmin Connect" name with its app tile.
          Live coaching (parked, LIVE_COACHING_ENABLED) would sit in the same card. */}
      <Card className="p-4">
        <View className="flex-row justify-between items-center">
          <View className="flex-row items-center gap-3 flex-1 mr-2">
            <Image
              source={require('../../../assets/images/garmin-connect-tile.png')}
              style={{ width: 40, height: 40, borderRadius: 10 }}
              contentFit="contain"
              accessibilityLabel="Garmin Connect"
            />
            <View className="flex-1">
              <Text className="text-sm font-bold text-theme-text">{t('connections.garminConnect')}</Text>
              <Text className="text-xs text-theme-muted mt-0.5">
                {isGarminConnected ? t('connections.connected', 'Connected') : t('connections.disconnected', 'Not connected')}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync();
              if (isGarminConnected) setShowGarminManage((prev) => !prev);
              else onConnectGarmin();
            }}
            disabled={garminLoading}
            className={`px-3 py-1.5 rounded-lg border ${
              isGarminConnected ? 'bg-theme-bg border-theme-border' : 'bg-theme-accent/10 border-theme-accent/30'
            }`}
          >
            {garminLoading ? (
              <ActivityIndicator size="small" color={isGarminConnected ? theme.textSecondary : theme.tint} />
            ) : (
              <Text className={`text-xs font-bold ${isGarminConnected ? 'text-theme-text' : 'text-theme-accent'}`}>
                {isGarminConnected && showGarminManage
                  ? t('common.done', 'Done')
                  : isGarminConnected
                    ? t('common.manage', 'Manage')
                    : t('common.connect', 'Connect')}
              </Text>
            )}
          </TouchableOpacity>
        </View>
        {showGarminManage && isGarminConnected && (
          <View className="mt-3 pt-3 border-t border-theme-border/50 gap-y-3">
            <Text className="text-xs text-theme-muted leading-relaxed">{t('connections.garminOfficialHint')}</Text>
            <TouchableOpacity
              onPress={onDisconnectGarmin}
              disabled={garminLoading}
              className="py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 flex-row items-center justify-center"
            >
              <Ionicons name="unlink-outline" size={14} color="#EF4444" />
              <Text className="text-xs font-bold text-rose-500 ml-1.5">{t('connections.disconnectGarmin')}</Text>
            </TouchableOpacity>
          </View>
        )}
        {LIVE_COACHING_ENABLED && (
          <View className="mt-3 pt-3 border-t border-theme-border/50">
            <LiveCoachingCard embedded />
          </View>
        )}
      </Card>

      {/* SUUNTO INTEGRATION */}
      <Card className="p-4">
        <View className="flex-row justify-between items-center">
          <View className="flex-row items-center gap-3 flex-1 mr-2">
            <View className="w-10 h-10 rounded-xl bg-red-500/10 items-center justify-center">
              <Ionicons name="watch-outline" size={20} color="#DC2626" />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-bold text-theme-text">{t('connections.suuntoIntegration')}</Text>
              <Text className="text-xs text-theme-muted mt-0.5">
                {isSuuntoConnected ? `${t('connections.connected', 'Connected')} · ${t('healthConnect.workoutSync')}` : t('connections.disconnected', 'Not connected')}
              </Text>
            </View>
          </View>

          <View className="flex-row items-center gap-2">
            {isSuuntoConnected && (
              <TouchableOpacity
                onPress={handleSyncSuunto}
                disabled={suuntoSyncing}
                className="p-2 rounded-lg bg-theme-bg border border-theme-border items-center justify-center"
              >
                {suuntoSyncing ? (
                  <ActivityIndicator size="small" color={theme.tint} />
                ) : (
                  <Ionicons name="sync-outline" size={15} color={theme.tint} />
                )}
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                if (isSuuntoConnected) {
                  setShowSuuntoManage((prev) => !prev);
                } else {
                  onConnectSuunto();
                }
              }}
              disabled={suuntoLoading}
              className={`px-3 py-1.5 rounded-lg border ${
                isSuuntoConnected
                  ? 'bg-theme-bg border-theme-border'
                  : 'bg-theme-accent/10 border-theme-accent/30'
              }`}
            >
              {suuntoLoading ? (
                <ActivityIndicator size="small" color={isSuuntoConnected ? theme.textSecondary : theme.tint} />
              ) : (
                <Text
                  className={`text-xs font-bold ${
                    isSuuntoConnected ? 'text-theme-text' : 'text-theme-accent'
                  }`}
                >
                  {isSuuntoConnected ? (showSuuntoManage ? t('common.done', 'Done') : t('common.manage', 'Manage')) : t('common.connect', 'Connect')}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {showSuuntoManage && isSuuntoConnected && (
          <View className="mt-3 pt-3 border-t border-theme-border/50 gap-y-3">
            <TouchableOpacity
              onPress={onDisconnectSuunto}
              disabled={suuntoLoading}
              className="py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 flex-row items-center justify-center"
            >
              <Ionicons name="unlink-outline" size={14} color="#EF4444" />
              <Text className="text-xs font-bold text-rose-500 ml-1.5">
                {t('connections.disconnectSuunto')}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </Card>

      {/* TRAINERDAY: planned bike sessions on the TrainerDay calendar (ERG) */}
      <Card className="p-4">
        <View className="flex-row justify-between items-center">
          <View className="flex-row items-center gap-3 flex-1 mr-2">
            <View className="w-10 h-10 rounded-xl bg-sky-500/10 items-center justify-center">
              <Ionicons name="bicycle-outline" size={20} color="#0EA5E9" />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-bold text-theme-text">{t('connections.trainerdayIntegration')}</Text>
              <Text className="text-xs text-theme-muted mt-0.5">
                {isTrainerDayConnected
                  ? `${t('connections.connected', 'Connected')} · ${t(
                      trainerDayNeedsPro ? 'connections.trainerdayNeedsPro' : 'connections.trainerdayStatus'
                    )}`
                  : t('connections.disconnected', 'Not connected')}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync();
              if (isTrainerDayConnected) {
                setShowTrainerDayManage((prev) => !prev);
              } else {
                onConnectTrainerDay();
              }
            }}
            disabled={trainerDayLoading}
            className={`px-3 py-1.5 rounded-lg border ${
              isTrainerDayConnected ? 'bg-theme-bg border-theme-border' : 'bg-theme-accent/10 border-theme-accent/30'
            }`}
          >
            {trainerDayLoading ? (
              <ActivityIndicator size="small" color={isTrainerDayConnected ? theme.textSecondary : theme.tint} />
            ) : (
              <Text className={`text-xs font-bold ${isTrainerDayConnected ? 'text-theme-text' : 'text-theme-accent'}`}>
                {isTrainerDayConnected
                  ? showTrainerDayManage
                    ? t('common.done', 'Done')
                    : t('common.manage', 'Manage')
                  : t('common.connect', 'Connect')}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        {showTrainerDayManage && isTrainerDayConnected && (
          <View className="mt-3 pt-3 border-t border-theme-border/50 gap-y-3">
            <Text className="text-xs text-theme-muted leading-4">
              {t(trainerDayNeedsPro ? 'connections.trainerdayNeedsProHint' : 'connections.trainerdayHint')}
            </Text>
            <TouchableOpacity
              onPress={onDisconnectTrainerDay}
              disabled={trainerDayLoading}
              className="py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 flex-row items-center justify-center"
            >
              <Ionicons name="unlink-outline" size={14} color="#EF4444" />
              <Text className="text-xs font-bold text-rose-500 ml-1.5">{t('connections.disconnectTrainerday')}</Text>
            </TouchableOpacity>
          </View>
        )}
      </Card>

      {/* 3. STRAVA INTEGRATION */}
      <Card className="p-4">
        <View className="flex-row justify-between items-center">
          <View className="flex-row items-center gap-3 flex-1 mr-2">
            <View className="w-10 h-10 rounded-xl bg-amber-500/10 items-center justify-center">
              <Ionicons name="fitness-outline" size={20} color="#EA580C" />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-bold text-theme-text">{t('connections.stravaIntegration')}</Text>
              <Text className="text-xs text-theme-muted mt-0.5">
                {isStravaConnected ? `${t('connections.connected', 'Connected')} · ${t('healthConnect.sharingActive')}` : t('connections.disconnected', 'Not connected')}
              </Text>
            </View>
          </View>

          <View className="flex-row items-center gap-2">
            {isStravaConnected && (
              <TouchableOpacity
                onPress={handleSyncStrava}
                disabled={stravaSyncing}
                className="p-2 rounded-lg bg-theme-bg border border-theme-border items-center justify-center"
              >
                {stravaSyncing ? (
                  <ActivityIndicator size="small" color={theme.tint} />
                ) : (
                  <Ionicons name="sync-outline" size={15} color={theme.tint} />
                )}
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                if (isStravaConnected) {
                  setShowStravaManage((prev) => !prev);
                } else {
                  onConnectStrava();
                }
              }}
              disabled={stravaLoading}
              className={`px-3 py-1.5 rounded-lg border ${
                isStravaConnected
                  ? 'bg-theme-bg border-theme-border'
                  : 'bg-theme-accent/10 border-theme-accent/30'
              }`}
            >
              {stravaLoading ? (
                <ActivityIndicator size="small" color={isStravaConnected ? theme.textSecondary : theme.tint} />
              ) : (
                <Text
                  className={`text-xs font-bold ${
                    isStravaConnected ? 'text-theme-text' : 'text-theme-accent'
                  }`}
                >
                  {isStravaConnected ? (showStravaManage ? t('common.done', 'Done') : t('common.manage', 'Manage')) : t('common.connect', 'Connect')}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* Expandable Strava Settings */}
        {showStravaManage && isStravaConnected && (
          <View className="mt-3 pt-3 border-t border-theme-border/50 gap-y-3">
            <TouchableOpacity
              onPress={onDisconnectStrava}
              disabled={stravaLoading}
              className="py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 flex-row items-center justify-center"
            >
              <Ionicons name="unlink-outline" size={14} color="#EF4444" />
              <Text className="text-xs font-bold text-rose-500 ml-1.5">
                {t('connections.disconnect', 'Disconnect Strava')}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </Card>

      {/* STRAVA AUTOMATIONS PER SPORT TYPE */}
      <Card className="p-4">
        <View className="flex-row items-center gap-2 pb-3 mb-3 border-b border-theme-border">
          <View className="w-2.5 h-2.5 rounded-full bg-theme-muted/50" />
          <Text className="text-theme-text font-bold text-sm">{t('connections.stravaAutomations')}</Text>
        </View>

        {/* SPORT SELECTOR TABS */}
        <View className="flex-row bg-theme-bg p-1 rounded-xl mb-4 border border-theme-border">
          {SPORT_OPTIONS.map((sport) => {
            const isSelected = selectedSport === sport.id;
            return (
              <TouchableOpacity
                key={sport.id}
                onPress={() => setSelectedSport(sport.id)}
                className={`flex-1 flex-row items-center justify-center py-2 rounded-lg gap-1 ${
                  isSelected ? 'bg-theme-card dark:bg-theme-border' : 'bg-transparent'
                }`}
              >
                <SportMedallion
                  // 'Other' would normalise to the Strength dumbbell.
                  sport={sport.id === 'Other' ? 'Cardio' : sport.id}
                  size={19}
                  emblem
                />
                <Text
                  numberOfLines={1}
                  className={`text-xs font-bold ${
                    isSelected ? 'text-theme-text' : 'text-theme-muted'
                  }`}
                >
                  {getSportOptionLabel(sport.id)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* TOGGLES FOR SELECTED SPORT */}
        {togglesLoading ? (
          <View className="py-6 items-center">
            <ActivityIndicator size="small" color={theme.tint} />
          </View>
        ) : (
          <View className="gap-y-3">
            {TOGGLE_ROWS.map((row, index) => {
              const isLocked = row.key === 'shareLink' && !linkIsOptional;
              const isLast = index === TOGGLE_ROWS.length - 1;
              return (
                <View
                  key={row.key}
                  className={`flex-row items-center justify-between py-2 ${isLast ? '' : 'border-b border-theme-border'
                    }`}
                >
                  <View className="flex-1 pr-3">
                    <Text className="text-theme-text font-bold text-xs">{getToggleRowTitle(row.key)}</Text>
                    {isLocked && (
                      <Text className="text-theme-muted text-xs font-rajdhani">
                        {t('connections.upgradeToRemoveCredit')}
                      </Text>
                    )}
                  </View>
                  {isLocked ? (
                    // A greyed-out switch stuck on read as broken: free athletes
                    // turned everything off and still saw the credit on Strava.
                    <TouchableOpacity
                      onPress={() => presentPaywall('connections').catch(() => {})}
                      activeOpacity={0.8}
                      className="px-2.5 py-1 rounded-full bg-theme-accent/10"
                    >
                      <Text className="text-theme-accent text-xs font-bold">{t('connections.rookaPlusOnly')}</Text>
                    </TouchableOpacity>
                  ) : (
                    <Switch
                      value={currentToggles[row.key]}
                      onValueChange={(val) => handleToggleChange(row.key, val)}
                      trackColor={{ false: theme.border, true: theme.accentStrong }}
                      ios_backgroundColor={theme.border}
                    />
                  )}
                </View>
              );
            })}
          </View>
        )}
      </Card>
    </View>
  );
};

/** Reads the Watch schedule from iOS whenever the Apple card is opened or the schedule changes. */
function WatchSummaryLoader({ active, onLoad }: { active: boolean; onLoad: (s: { count: number; next: Date | null } | null) => void }) {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const { getScheduledWatchSummary } = require('../../services/appleHealthService');
    const refresh = () => {
      getScheduledWatchSummary().then((summary: { count: number; next: Date | null } | null) => {
        if (!cancelled) onLoad(summary);
      });
    };
    refresh();
    const sub = DeviceEventEmitter.addListener('watchScheduleChanged', refresh);
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [active, onLoad]);
  return null;
}
