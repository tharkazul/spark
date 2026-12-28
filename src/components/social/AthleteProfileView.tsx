import React, { useState, useEffect } from 'react';
import { track } from '../../services/analytics';
import { useTheme } from '@/hooks/use-theme';
import { View, Text, ScrollView, TouchableOpacity, Image, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { LevelProgress } from '../ui/LevelProgress';
import { SportMedallion } from '../ui/SportMedallion';
import { GarminAttribution, garminActivityLabel } from '../ui/GarminAttribution';
import { SheetGrabber } from '@/components/ui/SheetGrabber';
import { RookaMark } from '../ui/RookaPoints';
import { Sparkline } from '../common/Sparkline';
import { useUser } from '../../context/UserStore';
import { useActivities } from '../../context/ActivityStore';
import { useLanguage } from '../../context/LanguageContext';
import { socialApi } from '../../services/apiServices';
import { PublicAthleteProfile } from '../../types/social';
import { getRookaLevelInfo } from '../../utils/gamification';
import { calculatePMCMetrics } from '../../utils/pmcUtils';
import { getFullProfilePhotoUrl } from '../../utils/avatarUtils';
import { Activity } from '../../types/activity';
import { AthleteProfileSkeleton } from '../skeletons/AthleteProfileSkeleton';
import { AchievementsCard } from './AchievementsCard';
import { sourceAttribution } from '../../utils/sourceAttribution';

export interface AthleteProfileViewProps {
  athleteId: number | string | null;
  onClose: () => void;
  onOpenActivity?: (id: string | number, activity?: Partial<Activity>) => void;
  isPushScreen?: boolean;
}

export const AthleteProfileView: React.FC<AthleteProfileViewProps> = ({
  athleteId,
  onClose,
  onOpenActivity,
  isPushScreen = false,
}) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = useLanguage();
  const { user: currentUser } = useUser();
  const { activities: currentActivities } = useActivities();
  const [loading, setLoading] = useState<boolean>(true);
  const [profile, setProfile] = useState<PublicAthleteProfile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!athleteId) {
      setProfile(null);
      setError(null);
      setLoading(false);
      return;
    }

    let isMounted = true;
    setLoading(true);
    setError(null);

    socialApi
      .getProfile(athleteId)
      .then((data) => {
        if (!isMounted) return;
        if (data) {
          setProfile(data);
        } else {
          setError(t('athleteProfile.profileNotFound'));
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Error loading athlete profile:', err);
        setError(t('uiExtra.profileLoadFailed'));
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [athleteId]);

  const removeConnection = async () => {
    if (!profile || !profile.id) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setProfile((prev) => (prev ? { ...prev, connectionStatus: 'none' } : null));
    try {
      const res = await socialApi.removeConnection(profile.id);
      if (!res || !res.success) throw new Error('Remove connection failed');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      console.error('Remove connection error, rolling back:', e);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setProfile((prev) => (prev ? { ...prev, connectionStatus: 'accepted' } : null));
      Alert.alert(t('athleteProfile.removeFailed'));
    }
  };

  const handleConnect = async () => {
    if (!profile || !profile.id) return;
    // Already sent: tapping again must not send another request.
    if (profile.connectionStatus === 'pending') return;
    if (profile.connectionStatus === 'accepted') {
      Alert.alert(
        t('athleteProfile.removeConnectionTitle', { name: profile.username }),
        t('athleteProfile.removeConnectionBody', { name: profile.username }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('athleteProfile.removeConnection'), style: 'destructive', onPress: removeConnection },
        ],
      );
      return;
    }
    const prevStatus = profile.connectionStatus;
    const isAccepting = profile.connectionStatus === 'pending_received';
    const nextStatus = isAccepting ? 'accepted' : 'pending';

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // Optimistically update connection status
    setProfile((prev) => (prev ? { ...prev, connectionStatus: nextStatus } : null));

    try {
      if (isAccepting) {
        const res = await socialApi.acceptUser(profile.id);
        if (!res || !res.success) throw new Error('Accept connection failed');
      } else {
        const res = await socialApi.connectUser(profile.id);
        if (!res || !res.success) throw new Error('Connect user failed');
        track('friend_request_sent');
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      console.error('Connection action error, rolling back:', e);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setProfile((prev) => (prev ? { ...prev, connectionStatus: prevStatus } : null));
    }
  };

  const isSelf = Boolean(
    (profile?.id && currentUser?.id && String(profile.id) === String(currentUser.id)) ||
    (profile?.username && currentUser?.username && profile.username.toLowerCase() === currentUser.username.toLowerCase()) ||
    profile?.connectionStatus === 'self' ||
    (athleteId && currentUser?.id && String(athleteId) === String(currentUser.id))
  );

  const activities =
    isSelf && (currentActivities?.length || 0) >= (profile?.activities?.length || 0)
      ? currentActivities
      : profile?.activities || [];

  const metrics =
    isSelf && currentUser?.athlete_metrics
      ? currentUser.athlete_metrics
      : profile?.athlete_metrics;

  const hasActivities = activities.length > 0;

  const activitiesTotalRooka = Math.round(
    activities.reduce((sum, a) => sum + (a.rooka_score || 0), 0)
  );

  const serverTotalRooka = isSelf
    ? (currentUser?.total_rooka || profile?.total_rooka || 0)
    : (profile?.total_rooka || 0);

  const effectiveTotalRooka = Math.round(serverTotalRooka > 0 ? serverTotalRooka : activitiesTotalRooka);

  const info = getRookaLevelInfo(effectiveTotalRooka);
  const levelInfo = {
    level: info.level,
    currentXp: info.totalRooka,
    nextLevelXp: info.nextLevelThreshold,
    progressPercent: info.progressPercent,
  };

  const xpPercent =
    levelInfo.progressPercent !== undefined
      ? levelInfo.progressPercent
      : Math.min(
          100,
          Math.round((levelInfo.currentXp / (levelInfo.nextLevelXp || 1)) * 100)
        );

  const pmcMetrics = calculatePMCMetrics(activities, metrics?.weight_kg || 0);

  const ctlHistory =
    pmcMetrics.ctlHistory?.length >= 2
      ? pmcMetrics.ctlHistory
      : profile?.trends?.ctl && profile.trends.ctl.length >= 2
      ? profile.trends.ctl
      : [];

  const atlHistory =
    pmcMetrics.atlHistory?.length >= 2
      ? pmcMetrics.atlHistory
      : profile?.trends?.atl && profile.trends.atl.length >= 2
      ? profile.trends.atl
      : [];

  const tsbHistory =
    pmcMetrics.tsbHistory?.length >= 2
      ? pmcMetrics.tsbHistory
      : profile?.trends?.tsb && profile.trends.tsb.length >= 2
      ? profile.trends.tsb
      : [];

  return (
    <View className="flex-1 bg-theme-bg">
      {/* Top Header / Pull Handle */}
      {isPushScreen ? (
        <View
          style={{ paddingTop: Math.max(insets.top, 16), paddingBottom: 12 }}
          className="px-4 flex-row items-center justify-between border-b border-theme-border bg-theme-bg"
        >
          <TouchableOpacity
            onPress={onClose}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 items-center justify-center shadow-xs"
          >
            <Ionicons name="chevron-back" size={22} color={theme.text} />
          </TouchableOpacity>

          <Text className="text-base font-bold text-theme-text" numberOfLines={1}>
            {profile?.username ? `${profile.username}` : t('athleteProfile.profileNotFound')}
          </Text>

          <View className="w-10" />
        </View>
      ) : (
        <View className="items-center pt-2.5 pb-1">
          <SheetGrabber />
        </View>
      )}

      {loading ? (
        <AthleteProfileSkeleton />
      ) : error || !profile ? (
        <View className="flex-1 items-center justify-center p-8">
          <Ionicons name="alert-circle-outline" size={44} color="#EF4444" />
          <Text className="text-base font-bold text-theme-text mt-3 text-center">
            {error || t('athleteProfile.profileNotFound')}
          </Text>
          <TouchableOpacity
            onPress={onClose}
            className="mt-6 bg-theme-accent-strong px-6 py-2.5 rounded-full"
          >
            <Text className="text-white font-extrabold text-sm">{t('athleteProfile.close')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: isPushScreen ? 16 : 6,
            paddingBottom: Math.max(insets.bottom, 24) + 20,
          }}
        >
          {/* HERO / IDENTITY CARD */}
          <Card className="mb-4 bg-theme-card p-5">
            <View className="flex-row items-center gap-x-4">
              {(() => {
                const avatarUri = getFullProfilePhotoUrl(
                  profile.profilePictureUrl || (profile as any).profile_picture_url
                );
                return avatarUri ? (
                  <Image source={{ uri: avatarUri }} className="w-16 h-16 rounded-full" />
                ) : (
                  <View className="w-16 h-16 rounded-full bg-theme-accent/20 items-center justify-center">
                    <Text className="text-2xl font-extrabold text-theme-accent">
                      {(profile.username || 'A').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                );
              })()}

              <View className="flex-1">
                <View className="flex-row items-center gap-x-2">
                  <Text className="text-lg font-extrabold text-theme-text" numberOfLines={1}>
                    {profile.username}
                  </Text>
                </View>

                {profile.activeTitle && (
                  <View className="self-start mt-1">
                    <Chip
                      variant="tier"
                      tier="legendary"
                      size="sm"
                      label={profile.activeTitle.title}
                    />
                  </View>
                )}

                <Text className="text-xs text-theme-muted mt-1">
                  {t('athleteProfile.memberSince', { year: (profile as any)?.created_at ? new Date((profile as any).created_at).getFullYear() : '2026' })}
                </Text>
              </View>

              {!isSelf && (
                <TouchableOpacity
                  onPress={handleConnect}
                  className={`px-4 py-2 rounded-full flex-row items-center gap-x-1.5 shadow-xs ${
                    profile.connectionStatus === 'accepted'
                      ? 'bg-slate-100 dark:bg-slate-800 border border-theme-border'
                      : profile.connectionStatus === 'pending'
                      ? 'bg-slate-200 dark:bg-slate-700'
                      : profile.connectionStatus === 'pending_received'
                      ? 'bg-theme-accent-strong'
                      : 'bg-theme-accent-strong'
                  }`}
                >
                  <Ionicons
                    name={
                      profile.connectionStatus === 'accepted'
                        ? 'checkmark'
                        : profile.connectionStatus === 'pending'
                        ? 'time-outline'
                        : profile.connectionStatus === 'pending_received'
                        ? 'person-add'
                        : 'person-add'
                    }
                    size={14}
                    color={
                      profile.connectionStatus === 'accepted'
                        ? theme.text
                        : profile.connectionStatus === 'pending'
                        ? theme.textSecondary
                        : '#FFFFFF'
                    }
                  />
                  <Text
                    className={`text-xs font-extrabold ${
                      profile.connectionStatus === 'accepted'
                        ? 'text-theme-text'
                        : profile.connectionStatus === 'pending'
                        ? 'text-theme-muted'
                        : 'text-white'
                    }`}
                  >
                    {profile.connectionStatus === 'accepted'
                      ? t('athleteProfile.friends')
                      : profile.connectionStatus === 'pending'
                      ? t('athleteProfile.pending')
                      : profile.connectionStatus === 'pending_received'
                      ? t('athleteProfile.accept')
                      : t('athleteProfile.follow')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </Card>

          {/* LEVEL & ROOKA POINTS CARD */}
          <Card className="mb-4 bg-theme-card p-5">
            <LevelProgress totalRooka={effectiveTotalRooka} />
          </Card>

          {/* PHYSIOLOGY PMC TELEMETRY CARD */}
          {hasActivities && (
            <Card className="mb-4 bg-theme-card p-5">
              <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider">
                {t('athleteProfile.physiologyLoad')}
              </Text>
              <GarminAttribution label={garminActivityLabel(activities as any[], 42)} className="mt-0.5" />
              <View className="mb-3" />

              <View className="space-y-3">
                {/* Fitness (CTL) */}
                <View className="flex-row items-center justify-between">
                  <View className="flex-1 pr-2">
                    <Text className="text-xs font-bold text-theme-text">{t('athleteProfile.fitnessCtl')}</Text>
                    <Text className="text-[11px] text-theme-muted">{t('athleteProfile.ctlSub')}</Text>
                  </View>
                  <Text className="text-sm font-extrabold font-mono text-theme-text w-12 text-right mr-3">
                    {Math.round(pmcMetrics.ctl)}
                  </Text>
                  <Sparkline
                    data={ctlHistory.length >= 2 ? ctlHistory : [10, 12, 14, 18, 22, 25]}
                    color="#10B981"
                    gradientFrom="#10B98133"
                    gradientTo="#10B98100"
                    targetUpper={pmcMetrics.fitnessTargetRange?.targetUpper ?? 30}
                    targetLower={pmcMetrics.fitnessTargetRange?.targetLower ?? 15}
                    targetUpperColor="#10B981"
                    targetLowerColor="#F43F5E"
                    width={110}
                    height={32}
                    strokeWidth={2}
                  />
                </View>

                {/* Fatigue (ATL) */}
                <View className="flex-row items-center justify-between">
                  <View className="flex-1 pr-2">
                    <Text className="text-xs font-bold text-theme-text">{t('athleteProfile.fatigueAtl')}</Text>
                    <Text className="text-[11px] text-theme-muted">{t('athleteProfile.atlSub')}</Text>
                  </View>
                  <Text className="text-sm font-extrabold font-mono text-theme-text w-12 text-right mr-3">
                    {Math.round(pmcMetrics.atl)}
                  </Text>
                  <Sparkline
                    data={atlHistory.length >= 2 ? atlHistory : [15, 20, 18, 25, 28, 30]}
                    color="#F59E0B"
                    gradientFrom="#F59E0B33"
                    gradientTo="#F59E0B00"
                    targetUpper={Math.max(Math.round(pmcMetrics.ctl + 20), 25)}
                    targetLower={Math.max(5, Math.round(pmcMetrics.ctl * 0.7))}
                    targetUpperColor="#F43F5E"
                    targetLowerColor="#10B981"
                    width={110}
                    height={32}
                    strokeWidth={2}
                  />
                </View>

                {/* Form (TSB) */}
                <View className="flex-row items-center justify-between">
                  <View className="flex-1 pr-2">
                    <Text className="text-xs font-bold text-theme-text">{t('athleteProfile.formTsb')}</Text>
                    <Text className="text-[11px] text-theme-muted">{t('athleteProfile.tsbSub')}</Text>
                  </View>
                  <Text
                    className={`text-sm font-extrabold font-mono w-12 text-right mr-3 ${
                      pmcMetrics.tsb >= 0 ? 'text-emerald-500' : 'text-amber-500'
                    }`}
                  >
                    {pmcMetrics.tsb >= 0 ? `+${Math.round(pmcMetrics.tsb)}` : Math.round(pmcMetrics.tsb)}
                  </Text>
                  <Sparkline
                    data={tsbHistory.length >= 2 ? tsbHistory : [5, 2, -4, -2, 4, 6]}
                    color="#208AEF"
                    gradientFrom="#208AEF33"
                    gradientTo="#208AEF00"
                    targetUpper={10}
                    targetLower={-20}
                    targetUpperColor="#10B981"
                    targetLowerColor="#F43F5E"
                    width={110}
                    height={32}
                    strokeWidth={2}
                  />
                </View>
              </View>
            </Card>
          )}

          {/* ACHIEVEMENTS */}
          {(isSelf || profile.connectionStatus === 'accepted') && (
            <View className="mb-4">
              <AchievementsCard
                variant="profile"
                userId={profile.id}
                initialAchievements={profile.achievements}
                activities={activities}
                rookaStartDate={profile.rooka_start_date}
              />
            </View>
          )}

          {/* RECENT ACTIVITIES */}
          {profile.recentActivities && profile.recentActivities.length > 0 && (
            <View className="mb-6">
              <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider mb-3 px-1">
                {t('athleteProfile.recentActivities', { count: profile.recentActivities.length })}
              </Text>

              {profile.recentActivities.map((act: any) => {
                return (
                  <TouchableOpacity
                    key={`profile-act-${act.id}`}
                    activeOpacity={0.8}
                    onPress={() => {
                      if (onOpenActivity) {
                        onOpenActivity(act.id, act);
                      }
                    }}
                    className="bg-theme-card border border-theme-border rounded-tile p-4 mb-2.5 flex-row items-center justify-between shadow-xs"
                  >
                    <View className="flex-row items-center gap-x-3 flex-1 pr-2">
                      <SportMedallion sport={act.sport_type} title={act.name || act.title} size={40} className="mr-1" />
                      <View className="flex-1">
                        <Text className="text-sm font-bold text-theme-text" numberOfLines={1}>
                          {act.name || act.title || t('activityDetail.workout')}
                        </Text>
                        <GarminAttribution label={sourceAttribution(act)} />
                        <Text className="text-xs text-theme-muted mt-0.5">
                          {act.start_date ? act.start_date.substring(0, 10) : t('uiExtra.recent')}
                          {typeof act.distance_km === 'number' && act.distance_km > 0
                            ? ` · ${act.distance_km.toFixed(1)} km`
                            : ''}
                          {typeof act.moving_time_min === 'number' && act.moving_time_min > 0
                            ? ` · ${Math.round(act.moving_time_min)} min`
                            : ''}
                        </Text>
                      </View>
                    </View>

                    {act.rooka_score || act.spark_score ? (
                      <View className="px-2.5 py-1 bg-theme-accent/15 rounded-full flex-row items-center">
                        <RookaMark size={11} color={theme.tint} />
                        <Text className="text-xs font-extrabold font-rajdhani text-theme-accent ml-1">
                          +{Math.round(act.rooka_score || act.spark_score || 0)}
                        </Text>
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
};
