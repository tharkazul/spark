import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, DeviceEventEmitter } from 'react-native';
import { router } from 'expo-router';
import { Card } from '../ui/Card';
import { AnatomicalBodyMap, ActiveNiggle, partMatchesNiggle, getBodyPartLabel } from './AnatomicalBodyMap';
import { BodyPartSheet } from './BodyPartSheet';
import { LogNiggleModal } from '../dashboard/LogNiggleModal';
import { NiggleCard } from '../health/NiggleCard';
import { SonarSleepCard } from '../health/SonarSleepCard';
import { SonarVitalsCard } from '../health/SonarVitalsCard';
import { CycleTrackingWidget } from './CycleTrackingWidget';
import { FuelingPreviewCard } from './FuelingPreviewCard';
import { Sparkline } from '../common/Sparkline';
import { LogWeightModal } from '../dashboard/LogWeightModal';
import { ScalePressable } from '../ui/ScalePressable';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { useHealth } from '../../context/HealthStore';
import { useLanguage } from '../../context/LanguageContext';
import { useUser } from '../../context/UserStore';
import { useActivities } from '../../context/ActivityStore';
import { usePhysique } from '../../context/PhysiqueStore';
import { useCoachChat } from '../../context/CoachChatStore';
import { useTheme } from '@/hooks/use-theme';
import { calculatePMCMetrics } from '../../utils/pmcUtils';
import { fatiguePercentages } from '../../domain/muscleLoad';
import {
  computeCardiovascularStrain,
  AppleHealthDailyBiometrics,
  getCachedTodayBiometrics,
  fetchTodayBiometricsFromServer,
  fetchRecentBiometricsFromServer,
  fetchRecoveryHistoryFromServer,
} from '../../services/appleHealthService';

interface BodySubTabProps {
  initialNiggles?: ActiveNiggle[];
  onSaveNiggle?: (niggle: ActiveNiggle) => void;
  onResolveNiggle?: (id: number | string) => void;
  onOpenNutrition?: () => void;
}

export const BodySubTab: React.FC<BodySubTabProps> = ({
  onSaveNiggle,
  onResolveNiggle,
  onOpenNutrition,
}) => {
  const theme = useTheme();
  const { t } = useLanguage();
  const { user } = useUser();
  const { activities } = useActivities();
  const { physiqueLogs, logPhysique } = usePhysique();
  const { niggles: storeNiggles, saveNiggle: storeSaveNiggle, resolveNiggle: storeResolveNiggle } = useHealth();
  const niggles = storeNiggles as ActiveNiggle[];
  const { sendMessage } = useCoachChat();

  const [modalVisible, setModalVisible] = useState(false);
  const [logNewVisible, setLogNewVisible] = useState(false);
  const [logWeightModalVisible, setLogWeightModalVisible] = useState(false);
  const [todayBiometrics, setTodayBiometrics] = useState<AppleHealthDailyBiometrics | null>(null);
  const [recentBiometrics, setRecentBiometrics] = useState<AppleHealthDailyBiometrics[]>([]);
  const [historyBiometrics, setHistoryBiometrics] = useState<AppleHealthDailyBiometrics[]>([]);

  const loadBiometrics = useCallback(async () => {
    try {
      const [freshToday, freshRecent, freshHistory] = await Promise.allSettled([
        fetchTodayBiometricsFromServer(),
        fetchRecentBiometricsFromServer(7),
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
      console.warn('[BodySubTab] Biometrics fetch failed:', e);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getCachedTodayBiometrics().then((cached) => {
      if (!cancelled && cached) setTodayBiometrics(cached);
    });
    loadBiometrics();

    const sub = DeviceEventEmitter.addListener('refreshProgress', () => {
      loadBiometrics();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [loadBiometrics]);

  // Computed once for the map and the body-part sheet, so the sheet explains exactly the colour the
  // athlete tapped (ROO-31).
  const fatigueScores = useMemo(() => fatiguePercentages(activities as any), [activities]);
  const cardioStrain = useMemo(
    () => computeCardiovascularStrain(todayBiometrics, recentBiometrics, historyBiometrics),
    // t: the strain's headline and advice are translated text, so a language switch recomputes them
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todayBiometrics, recentBiometrics, historyBiometrics, t]
  );

  const pmcMetrics = calculatePMCMetrics(
    activities,
    user?.athlete_metrics?.weight_kg || 0,
    physiqueLogs
  );

  // The tapped body part, for the body-part sheet
  const [selectedPartId, setSelectedPartId] = useState<string>('left_ankle_foot');
  const [selectedPartName, setSelectedPartName] = useState<string>(() => getBodyPartLabel('left_ankle_foot'));
  const selectedNiggle = useMemo(
    () => niggles.find((n) => partMatchesNiggle(selectedPartId, n.body_part)) || null,
    [niggles, selectedPartId]
  );

  const handleSelectBodyPart = (partId: string, displayName: string) => {
    setSelectedPartId(partId);
    setSelectedPartName(displayName);
    setModalVisible(true);
  };

  const handleSave = (severity: number, notes: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    const newNiggle: ActiveNiggle = {
      // An existing niggle keeps its id, so saving updates it instead of adding a second one
      id: selectedNiggle?.id || Date.now(),
      body_part: selectedPartId,
      severity,
      notes,
    };

    storeSaveNiggle(newNiggle);
    if (onSaveNiggle) onSaveNiggle(newNiggle);
    setModalVisible(false);
  };

  const handleResolve = (id: number | string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    storeResolveNiggle(id);
    if (onResolveNiggle) onResolveNiggle(id);
    if (modalVisible) setModalVisible(false);
  };

  const handleSaveWeight = async (newWeight: number) => {
    try {
      if (logPhysique) {
        await logPhysique({ weight_kg: newWeight });
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setLogWeightModalVisible(false);
    } catch (err) {
      console.error('Failed to log weight:', err);
    }
  };

  return (
    <View className="gap-y-4 pb-8">
      {/* 1. BODY WEIGHT & TREND CARD */}
      <Card className="p-4 bg-theme-card border border-theme-border">
        <View className="flex-row items-center justify-between mb-3">
          <View className="flex-row items-center gap-2">
            <View className="w-2 h-2 rounded-full bg-theme-muted/50" />
            <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider">
              {t('dashboard.bodyWeight', 'Body Weight')}
            </Text>
          </View>

          <ScalePressable
            onPress={() => {
              Haptics.selectionAsync();
              setLogWeightModalVisible(true);
            }}
            activeScale={0.96}
            haptic="selection"
            className="flex-row items-center gap-1 px-2.5 py-1 rounded-full bg-theme-accent/10 border border-theme-accent/20"
          >
            <Ionicons name="add-circle-outline" size={14} color={theme.tint} />
            <Text className="text-xs font-bold text-theme-accent">{t('dashboard.logWeight', 'Log Weight')}</Text>
          </ScalePressable>
        </View>

        <View className="flex-row items-center justify-between bg-theme-inset rounded-inset p-3">
          <View>
            <Text className="text-xs font-semibold text-theme-muted mb-0.5">
              {t('bodyTab.current', 'Current')}
            </Text>
            <View className="flex-row items-baseline gap-1">
              <Text className="text-2xl font-bold font-rajdhani text-theme-text tabular-nums">
                {pmcMetrics.weightKg > 0 ? pmcMetrics.weightKg.toFixed(1) : '—'}
              </Text>
              <Text className="text-xs font-semibold text-theme-muted">kg</Text>
            </View>
          </View>

          {/* Sparkline trend */}
          <View className="w-40 items-end justify-center">
            {pmcMetrics.weightPoints.length > 0 ? (
              <Sparkline
                data={pmcMetrics.weightPoints}
                width={156}
                height={36}
                color={theme.tint}
                targetUpper={pmcMetrics.weightKg > 0 ? Math.round((pmcMetrics.weightKg + 1.0) * 10) / 10 : null}
                targetLower={pmcMetrics.weightKg > 0 ? Math.round((pmcMetrics.weightKg - 1.0) * 10) / 10 : null}
                targetUpperColor={theme.tint}
                targetLowerColor={theme.tint}
                minRangePadding={1.5}
                showEndDot
              />
            ) : null}
          </View>
        </View>
      </Card>

      {/* 1b. DAILY FUELING & NUTRITION (moved here from Overview) */}
      <FuelingPreviewCard onOpenNutrition={onOpenNutrition} />

      {/* 2. INJURY TRACKER & ANATOMICAL BODY MAP CARD */}
      <Card className="bg-theme-card">
        <View className="flex-row items-center justify-between mb-2">
          <View className="flex-row items-center gap-2">
            <View className="w-2 h-2 rounded-full bg-theme-accent" />
            <Text className="text-xs font-bold text-theme-muted uppercase tracking-wider">
              {t('dashboard.injuryHeatmap', 'Injury & Soreness Heatmap')}
            </Text>
          </View>
          {/* A status, not an action: quiet when there is nothing to report,
              the warning colour only when there is. */}
          <Text className={`text-xs font-semibold ${niggles.length === 0 ? 'text-theme-muted' : 'text-semantic-warning'}`}>
            {niggles.length === 0
              ? t('progress.noIssues', 'No issues')
              : niggles.length === 1
              ? t('progress.oneIssue', '1 issue')
              : t('progress.issueCount', '{count} issues', { count: niggles.length })}
          </Text>
        </View>

        {/* High-detail Anatomical Body Map HUD */}
        <AnatomicalBodyMap
          activeNiggles={niggles}
          onSelectBodyPart={handleSelectBodyPart}
          biometrics={todayBiometrics}
          recentBiometrics={recentBiometrics}
          historyBiometrics={historyBiometrics}
          fatigueScores={fatigueScores}
          cardioStrain={cardioStrain}
        />
      </Card>

      {/* 3. ACTIVE ISSUES FEED & PLAN ADAPTATIONS */}
      <NiggleCard
        niggles={niggles}
        onSelectBodyPart={handleSelectBodyPart}
        onResolveNiggle={handleResolve}
        // No body part yet: the report form picks one (from the words or by hand), as from the + menu
        onLogNew={() => setLogNewVisible(true)}
      />

      {/* 4. SONAR AI SLEEP ANALYSIS CARD */}
      <SonarSleepCard biometrics={todayBiometrics} />

      {/* 5. SONAR AI VITAL TRENDS CARD (HRV, RHR, Resting) */}
      <SonarVitalsCard biometrics={todayBiometrics} recentBiometrics={recentBiometrics} />

      {/* 6. CYCLE TRACKER & COACH SYNC WIDGET */}
      <CycleTrackingWidget />

      {/* BODY PART SHEET: fatigue, strain and niggle for the tapped part, then "Add niggle" */}
      <BodyPartSheet
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        partId={selectedPartId}
        partName={selectedPartName}
        fatigueScores={fatigueScores}
        activities={activities as any}
        cardioStrain={cardioStrain}
        niggle={selectedNiggle}
        onSave={handleSave}
        onResolve={handleResolve}
      />

      {/* REPORT A NIGGLE WITHOUT A BODY PART (NiggleCard "Log new"): same flow as the + menu */}
      <LogNiggleModal
        visible={logNewVisible}
        onClose={() => setLogNewVisible(false)}
        onSendToCoach={(desc, sev, _partId, partName) => {
          const areaPrefix = partName ? `[${partName}] ` : '';
          sendMessage(
            t('quickActions.niggleReportMessage', 'I have a niggle / injury to report: {area}{desc} (Severity: {sev}/10). Can you provide recovery advice?', {
              area: areaPrefix,
              desc,
              sev,
            })
          );
          setLogNewVisible(false);
          router.push('/coach');
        }}
      />

      {/* LOG WEIGHT MODAL */}
      <LogWeightModal
        visible={logWeightModalVisible}
        previousWeight={pmcMetrics.weightKg > 0 ? pmcMetrics.weightKg : 70}
        onClose={() => setLogWeightModalVisible(false)}
        onSaveWeight={handleSaveWeight}
      />
    </View>
  );
};

export default BodySubTab;
