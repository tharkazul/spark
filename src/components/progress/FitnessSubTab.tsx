import React, { useState, useEffect, useCallback } from 'react';
import { View, DeviceEventEmitter } from 'react-native';
import { router } from 'expo-router';
import { useFocusEffect } from 'expo-router/react-navigation';
import * as Haptics from 'expo-haptics';
import { PMCMetricsCard } from '../dashboard/PMCMetricsCard';
import { FitnessTrendsChart } from './FitnessTrendsChart';
import { FitnessMetricsInfoModal } from './FitnessMetricsInfoModal';
import { CardioRecoveryTrendsCard } from './CardioRecoveryTrendsCard';
import { EmptyState } from '../ui/EmptyState';
import { useLanguage } from '../../context/LanguageContext';
import { useActivitySources } from '../../hooks/useActivitySources';
import { useUser } from '../../context/UserStore';
import { useCoachChat } from '../../context/CoachChatStore';
import { useActivities } from '../../context/ActivityStore';
import { usePhysique } from '../../context/PhysiqueStore';
import { calculatePMCMetrics } from '../../utils/pmcUtils';
import { garminActivityLabel } from '../ui/GarminAttribution';
import {
  AppleHealthDailyBiometrics,
  getCachedTodayBiometrics,
  fetchTodayBiometricsFromServer,
  fetchRecentBiometricsFromServer,
  fetchRecoveryHistoryFromServer,
} from '../../services/appleHealthService';

export const FitnessSubTab: React.FC = () => {
  const { user } = useUser();
  const { activities, loading: activitiesLoading } = useActivities();
  const { physiqueLogs, loading: physiqueLoading } = usePhysique();
  const { t } = useLanguage();
  const { hasActivitySource } = useActivitySources();
  const { sendMessage } = useCoachChat();

  const [todayBiometrics, setTodayBiometrics] = useState<AppleHealthDailyBiometrics | null>(null);
  const [recentBiometrics, setRecentBiometrics] = useState<AppleHealthDailyBiometrics[]>([]);
  const [historyBiometrics, setHistoryBiometrics] = useState<AppleHealthDailyBiometrics[]>([]);
  const [showInfoModal, setShowInfoModal] = useState(false);

  const loadBiometrics = useCallback(async () => {
    try {
      const [freshToday, freshRecent, freshHistory] = await Promise.allSettled([
        fetchTodayBiometricsFromServer(),
        // 8 days, today included: the same week Home's recovery card compares with.
        fetchRecentBiometricsFromServer(8),
        fetchRecoveryHistoryFromServer(),
      ]);
      if (freshToday.status === 'fulfilled' && freshToday.value) {
        setTodayBiometrics(freshToday.value);
      }
      if (freshRecent.status === 'fulfilled' && Array.isArray(freshRecent.value)) {
        setRecentBiometrics(freshRecent.value);
      }
      if (freshHistory.status === 'fulfilled' && Array.isArray(freshHistory.value)) {
        setHistoryBiometrics(freshHistory.value);
      }
    } catch (e) {
      console.warn('[FitnessSubTab] Biometrics fetch failed:', e);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getCachedTodayBiometrics().then((cached) => {
      if (!cancelled && cached) setTodayBiometrics((prev) => prev || cached);
    });

    const sub = DeviceEventEmitter.addListener('refreshProgress', () => {
      loadBiometrics();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [loadBiometrics]);

  // On every visit, like Home's recovery card. Loading only once kept yesterday's numbers
  // when the app stayed open overnight: Progress said HRV 73 and "High Strain" while Home
  // showed today's 93 (3 Dec 2026).
  useFocusEffect(
    useCallback(() => {
      loadBiometrics();
    }, [loadBiometrics])
  );

  const pmcMetrics = calculatePMCMetrics(
    activities,
    user?.athlete_metrics?.weight_kg || 0,
    physiqueLogs
  );

  return (
    <View className="gap-y-4 pb-8">
      {/* Without a single workout the curves are flat zeros, which read as "no fitness". */}
      {!activitiesLoading && activities.length === 0 ? (
        <EmptyState
          preset="no-activity"
          title={t('progress.fitnessEmptyTitle')}
          subtitle={t(hasActivitySource ? 'progress.fitnessEmptyConnected' : 'progress.fitnessEmptyDisconnected')}
          action={
            hasActivitySource
              ? undefined
              : {
                  label: t('progress.fitnessEmptyAction'),
                  onPress: () => router.navigate({ pathname: '/(tabs)/profile', params: { subtab: 'connections' } }),
                  variant: 'primary',
                }
          }
        />
      ) : (
        <>
          {/* 1. PMC TELEMETRY METRICS CARDS WITH SPARKLINES (CTL, ATL, TSB, WEIGHT) */}
          <PMCMetricsCard
            ctl={pmcMetrics.ctl}
            atl={pmcMetrics.atl}
            tsb={pmcMetrics.tsb}
            readinessScore={pmcMetrics.readinessScore}
            weightKg={pmcMetrics.weightKg}
            ctlDelta={pmcMetrics.ctlDelta}
            atlDelta={pmcMetrics.atlDelta}
            ctlHistory={pmcMetrics.ctlHistory}
            atlHistory={pmcMetrics.atlHistory}
            tsbHistory={pmcMetrics.tsbHistory}
            weightHistory={pmcMetrics.weightHistory}
            weightPoints={pmcMetrics.weightPoints}
            tier={user?.subscription_tier || 'free'}
            loading={(activitiesLoading || physiqueLoading) && activities.length === 0}
            garminLabel={garminActivityLabel(activities as any[], 42)}
            fitnessTargetRange={pmcMetrics.fitnessTargetRange}
            onPressInfo={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setShowInfoModal(true);
            }}
          />

          {/* 2. 6-WEEK / 3-MONTH / 1-YEAR CHART OF FITNESS, FATIGUE & FORM + WEEKLY HOURS BY SPORT */}
          <FitnessTrendsChart
            history={pmcMetrics.fullHistory || []}
            activities={activities}
          />
        </>
      )}

      {/* 3. CARDIO & AUTONOMIC RECOVERY TELEMETRY (RHR, HRV, CARDIO STRAIN) */}
      <CardioRecoveryTrendsCard
        todayBiometrics={todayBiometrics}
        recentBiometrics={recentBiometrics}
        historyBiometrics={historyBiometrics}
        onAskCoach={(question) => {
          sendMessage(question);
          router.push('/coach');
        }}
      />

      <FitnessMetricsInfoModal
        visible={showInfoModal}
        onClose={() => setShowInfoModal(false)}
      />
    </View>
  );
};

export default FitnessSubTab;
