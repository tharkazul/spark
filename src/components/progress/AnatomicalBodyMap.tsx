import React, { useState, useRef, useEffect, useMemo } from 'react';
import { View, Text, TouchableOpacity, Pressable, StyleSheet, useColorScheme } from 'react-native';
import { Colors } from '@/constants/theme';
import Svg, { G, Path, Ellipse, Circle, Line } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useUser } from '../../context/UserStore';
import { useLanguage } from '../../context/LanguageContext';
import { translate } from '../../locales/i18n';
import { useActivities } from '../../context/ActivityStore';
import { fatiguePercentages, WINDOW_DAYS, MuscleShares } from '../../domain/muscleLoad';
import {
  BODY_PARTS_LOOKUP,
  PART_TO_MUSCLE_GROUP,
  getFatigueColor,
  partMatchesNiggle,
  getBodyPartFromCoordinates,
  CARDIO_STRAIN_PARTS,
} from '../../domain/bodyMapLogic';
import { GarminAttribution, garminActivityLabel, garminHealthLabel } from '../ui/GarminAttribution';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import {
  AppleHealthDailyBiometrics,
  CardiovascularStrainResult,
  computeCardiovascularStrain,
} from '../../services/appleHealthService';
import {
  getBodyModelSpec,
  BODY_VIEWBOX_WIDTH,
  BODY_VIEWBOX_HEIGHT,
  BodySize,
  BodyGender,
  BodyView,
  BodyElement,
} from '../../constants/bodyModels';

export type { BodySize, BodyGender, BodyView };

export interface ActiveNiggle {
  id?: number | string;
  body_part: string;
  severity: number; // 1 - 5
  notes?: string;
}

export interface AnatomicalBodyMapProps {
  activeNiggles?: ActiveNiggle[];
  onSelectBodyPart?: (bodyPartId: string, displayName: string) => void;
  /** Exercise mode: colour these parts (primary / secondary muscles) instead of fatigue, without the health overlays. */
  highlightParts?: Record<string, 'primary' | 'secondary'>;
  initialView?: BodyView;
  initialSize?: BodySize;
  onSizeChange?: (size: BodySize) => void;
  genderOverride?: BodyGender;
  biometrics?: AppleHealthDailyBiometrics | null;
  recentBiometrics?: AppleHealthDailyBiometrics[];
  /** Up to 30 days for the recovery trend (fetchRecoveryHistoryFromServer); without it, the trend only sees recentBiometrics. */
  historyBiometrics?: AppleHealthDailyBiometrics[];
  /** Muscle fatigue computed by the parent, so a sheet next to the map shows the same numbers. Computed here when absent. */
  fatigueScores?: MuscleShares;
  /** Heart & recovery strain computed by the parent, for the same reason. Computed here from the biometrics when absent. */
  cardioStrain?: CardiovascularStrainResult;
}

export {
  BODY_PARTS_LOOKUP,
  PART_TO_MUSCLE_GROUP,
  getFatigueColor,
  partMatchesNiggle,
  getBodyPartFromCoordinates,
};

/** Localized display name for a body part ID (falls back to a readable version of the ID). */
export const getBodyPartLabel = (partId: string): string => {
  if (!partId) return '';
  const key = `bodyParts.${partId}`;
  const label = translate(key);
  return label !== key ? label : BODY_PARTS_LOOKUP[partId] || partId.replace(/_/g, ' ');
};

// High-detail 4:7 (768 x 1344) HUD canvas dimensions:
const HUD_CANVAS_WIDTH = 212;
const HUD_CANVAS_HEIGHT = 371;
const COMPACT_CANVAS_WIDTH = 144;
const COMPACT_CANVAS_HEIGHT = 252;

const GRID_COLS = [40, 80, 120, 160, 200, 240, 280];
const GRID_ROWS = [42, 84, 126, 168, 210, 252, 294, 336];

interface PartVisualStyle {
  fill: string;
  fillOpacity: number;
  stroke: string;
  strokeWidth: number;
  strokeOpacity: number;
}

export const AnatomicalBodyMap: React.FC<AnatomicalBodyMapProps> = ({
  activeNiggles = [],
  onSelectBodyPart,
  initialSize,
  genderOverride,
  biometrics,
  recentBiometrics = [],
  historyBiometrics,
  highlightParts,
  initialView,
  fatigueScores: fatigueScoresProp,
  cardioStrain: cardioStrainProp,
}) => {
  const isExerciseMode = Boolean(highlightParts);
  const isCompact = isExerciseMode || initialSize === 'small';
  const canvasWidth = isCompact ? COMPACT_CANVAS_WIDTH : HUD_CANVAS_WIDTH;
  const canvasHeight = isCompact ? COMPACT_CANVAS_HEIGHT : HUD_CANVAS_HEIGHT;

  const { user } = useUser();
  const { activities } = useActivities();
  const { t } = useLanguage();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const [view, setView] = useState<BodyView>(initialView || 'front');
  useEffect(() => {
    if (initialView) setView(initialView);
  }, [initialView]);

  const [showCardioModal, setShowCardioModal] = useState(false);
  const lastPressTime = useRef<number>(0);

  // Gender auto-selection from Rooka athlete settings (Male -> male, Female/other -> female)
  const effectiveGender: BodyGender = useMemo(() => {
    if (genderOverride) return genderOverride;
    const g = user?.gender?.trim().toLowerCase();
    if (g === 'male') return 'male';
    return 'female';
  }, [genderOverride, user?.gender]);

  // Compute 7-day workload muscle fatigue percentages from activities:
  const ownFatigueScores = useMemo(() => {
    return fatigueScoresProp ? null : fatiguePercentages(activities as any);
  }, [activities, fatigueScoresProp]);
  const fatigueScores = fatigueScoresProp ?? ownFatigueScores;

  // Garmin brand attribution when muscle load or cardio strain uses Garmin data
  const garminLabel = useMemo(() => {
    if (isExerciseMode) return null;
    return garminActivityLabel(activities as any[], WINDOW_DAYS) || garminHealthLabel([biometrics, ...recentBiometrics]);
  }, [isExerciseMode, activities, biometrics, recentBiometrics]);

  // Compute systemic cardiovascular & autonomic recovery strain:
  const ownCardioStrain = useMemo(() => {
    if (cardioStrainProp && !isExerciseMode) return null;
    return computeCardiovascularStrain(
      isExerciseMode ? null : biometrics,
      isExerciseMode ? [] : recentBiometrics,
      isExerciseMode ? [] : historyBiometrics
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [biometrics, recentBiometrics, historyBiometrics, t, cardioStrainProp, isExerciseMode]);
  const cardioStrain = (cardioStrainProp && !isExerciseMode ? cardioStrainProp : ownCardioStrain)!;

  const frontSpec = useMemo(() => getBodyModelSpec(effectiveGender, 'front'), [effectiveGender]);
  const backSpec = useMemo(() => getBodyModelSpec(effectiveGender, 'back'), [effectiveGender]);
  const modelSpec = view === 'back' ? backSpec : frontSpec;

  // Count active niggles per view so the Front/Back toggle badges whichever side has an active issue
  const viewIssueSummary = useMemo(() => {
    if (isExerciseMode || activeNiggles.length === 0) {
      return { frontCount: 0, backCount: 0, frontMaxSev: 0, backMaxSev: 0 };
    }
    const frontParts = Object.keys(frontSpec.partAnchors);
    const backParts = Object.keys(backSpec.partAnchors);
    let frontCount = 0;
    let backCount = 0;
    let frontMaxSev = 0;
    let backMaxSev = 0;

    for (const n of activeNiggles) {
      const sev = Number(n.severity) || 1;
      if (frontParts.some((pid) => partMatchesNiggle(pid, n.body_part))) {
        frontCount++;
        if (sev > frontMaxSev) frontMaxSev = sev;
      }
      if (backParts.some((pid) => partMatchesNiggle(pid, n.body_part))) {
        backCount++;
        if (sev > backMaxSev) backMaxSev = sev;
      }
    }
    return { frontCount, backCount, frontMaxSev, backMaxSev };
  }, [isExerciseMode, activeNiggles, frontSpec, backSpec]);

  const getNiggleSeverity = (partId: string): number => {
    let maxSev = 0;
    for (const n of activeNiggles) {
      if (partMatchesNiggle(partId, n.body_part)) {
        const sev = Number(n.severity) || 1;
        if (sev > maxSev) maxSev = sev;
      }
    }
    return maxSev;
  };

  // Resolve active niggle radar targets visible on the current view
  const visibleRadarTargets = useMemo(() => {
    if (isExerciseMode || activeNiggles.length === 0) return [];
    const targets: {
      key: string;
      partId: string;
      label: string;
      severity: number;
      cx: number;
      cy: number;
      color: string;
    }[] = [];
    const seenParts = new Set<string>();

    const sortedNiggles = [...activeNiggles].sort((a, b) => Number(b.severity) - Number(a.severity));
    for (const n of sortedNiggles) {
      const matchedPartId = Object.keys(modelSpec.partAnchors).find((pid) =>
        partMatchesNiggle(pid, n.body_part)
      );
      if (!matchedPartId || seenParts.has(matchedPartId)) continue;
      seenParts.add(matchedPartId);

      const anchor = modelSpec.partAnchors[matchedPartId];
      const sev = Number(n.severity) || 1;
      const color = sev >= 4 ? '#EF4444' : sev >= 2 ? '#F97316' : '#F59E0B';
      targets.push({
        key: `${matchedPartId}_${n.id ?? sev}`,
        partId: matchedPartId,
        label: getBodyPartLabel(matchedPartId),
        severity: sev,
        cx: anchor.cx,
        cy: anchor.cy,
        color,
      });
    }
    return targets;
  }, [isExerciseMode, activeNiggles, modelSpec]);

  const primaryCallout = visibleRadarTargets[0] || null;

  const formatSeverityText = (sev: number): string => {
    if (sev >= 4) return t('niggleAdjust.severitySevere', { level: sev });
    if (sev >= 2) return t('niggleAdjust.severityModerate', { level: sev });
    return t('niggleAdjust.severityTwinge');
  };

  const getPartStyle = (partId: string, isExtremity?: boolean): PartVisualStyle => {
    // 1. Exercise highlight mode (primary / secondary / neutral)
    if (highlightParts) {
      const level = highlightParts[partId];
      if (level === 'primary') {
        return {
          fill: '#0EA5E9',
          fillOpacity: isDark ? 0.52 : 0.45,
          stroke: isDark ? '#38BDF8' : '#0284C7',
          strokeWidth: 5.2,
          strokeOpacity: 0.95,
        };
      }
      if (level === 'secondary') {
        return {
          fill: '#38BDF8',
          fillOpacity: isDark ? 0.25 : 0.22,
          stroke: isDark ? '#7DD3FC' : '#0369A1',
          strokeWidth: 4.0,
          strokeOpacity: 0.8,
        };
      }
      if (isExtremity) {
        return {
          fill: 'transparent',
          fillOpacity: 0,
          stroke: 'transparent',
          strokeWidth: 0,
          strokeOpacity: 0,
        };
      }
      return {
        fill: isDark ? '#334155' : '#94A3B8',
        fillOpacity: isDark ? 0.22 : 0.16,
        stroke: isDark ? '#475569' : '#94A3B8',
        strokeWidth: 3.0,
        strokeOpacity: isDark ? 0.55 : 0.45,
      };
    }

    const niggleSev = getNiggleSeverity(partId);

    // 2. Active injury / soreness niggle: luminous warning/error glow
    if (niggleSev >= 4) {
      return {
        fill: '#EF4444',
        fillOpacity: isDark ? 0.56 : 0.48,
        stroke: isDark ? '#FCA5A5' : '#DC2626',
        strokeWidth: 6.4,
        strokeOpacity: 1,
      };
    }
    if (niggleSev >= 2) {
      return {
        fill: '#F97316',
        fillOpacity: isDark ? 0.52 : 0.44,
        stroke: isDark ? '#FDBA74' : '#EA580C',
        strokeWidth: 5.8,
        strokeOpacity: 1,
      };
    }
    if (niggleSev === 1) {
      return {
        fill: '#F59E0B',
        fillOpacity: isDark ? 0.48 : 0.40,
        stroke: isDark ? '#FDE68A' : '#D97706',
        strokeWidth: 5.4,
        strokeOpacity: 1,
      };
    }

    // Healthy extremities (head, hands, feet) stay sleek unfilled silhouette glass inside the body contour
    if (isExtremity) {
      return {
        fill: 'transparent',
        fillOpacity: 0,
        stroke: 'transparent',
        strokeWidth: 0,
        strokeOpacity: 0,
      };
    }

    // 3. Cardiovascular Core Strain on chest & upper core
    if (CARDIO_STRAIN_PARTS.includes(partId) && cardioStrain.strainLevel !== 'none') {
      if (cardioStrain.strainLevel === 'high') {
        return {
          fill: '#EF4444',
          fillOpacity: isDark ? 0.46 : 0.38,
          stroke: isDark ? '#FCA5A5' : '#DC2626',
          strokeWidth: 5.2,
          strokeOpacity: 0.95,
        };
      }
      if (cardioStrain.strainLevel === 'elevated') {
        return {
          fill: '#F59E0B',
          fillOpacity: isDark ? 0.42 : 0.35,
          stroke: isDark ? '#FCD34D' : '#D97706',
          strokeWidth: 4.8,
          strokeOpacity: 0.95,
        };
      }
      if (cardioStrain.strainLevel === 'moderate') {
        return {
          fill: '#EAB308',
          fillOpacity: isDark ? 0.38 : 0.32,
          stroke: isDark ? '#FEF08A' : '#CA8A04',
          strokeWidth: 4.4,
          strokeOpacity: 0.9,
        };
      }
    }

    // 4. Translucent HUD glass muscle fatigue fill + luminous rim stroke
    const muscleGroup = PART_TO_MUSCLE_GROUP[partId];
    const fatiguePct = muscleGroup && fatigueScores ? (fatigueScores[muscleGroup] ?? 0) : 0;
    const tone = getFatigueColor(fatiguePct);

    return {
      fill: tone,
      fillOpacity: isDark ? 0.34 : 0.28,
      stroke: tone,
      strokeWidth: 4.0,
      strokeOpacity: isDark ? 0.92 : 0.88,
    };
  };

  const handlePress = (partId: string) => {
    if (isExerciseMode || !onSelectBodyPart) return;
    const now = Date.now();
    if (now - lastPressTime.current < 300) return;
    lastPressTime.current = now;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    // The chest used to open the heart & recovery sheet here, which left no way to log a chest
    // niggle while strain showed. The body-part sheet now explains the strain itself (ROO-31);
    // the strain chip and the pulse marker still open the full heart & recovery sheet.
    const name = getBodyPartLabel(partId);
    onSelectBodyPart(partId, name);
  };

  const stageBg = isDark ? '#0B1322' : '#F1F5F9';
  const stageBorder = isDark ? 'rgba(56, 189, 248, 0.16)' : '#CBD5E1';
  const gridColor = isDark ? '#38BDF8' : '#64748B';
  const outerContourColor = isDark ? '#6B8CAE' : '#64748B';
  const innerBaseColor = isDark ? '#0E182A' : '#E2E8F0';

  // Position floating callout badge vertically aligned with primaryCallout
  const calloutOverlay = useMemo(() => {
    if (!primaryCallout || isCompact) return null;
    const yPx = (primaryCallout.cy / BODY_VIEWBOX_HEIGHT) * canvasHeight + 12;
    const clampedTop = Math.max(12, Math.min(canvasHeight - 36, yPx - 20));
    const isRightSideOfScreen = primaryCallout.cx >= 383;
    return {
      top: clampedTop,
      side: isRightSideOfScreen ? ('right' as const) : ('left' as const),
      target: primaryCallout,
    };
  }, [primaryCallout, isCompact, canvasHeight]);

  return (
    <View className="items-center py-1 w-full">
      <GarminAttribution label={garminLabel} className="self-start px-1 mb-2" />

      {/* Top Controls: Sleek Front / Back Segmented HUD Pill */}
      <View className="flex-row items-center justify-between w-full mb-3 px-0.5">
        <View
          className="flex-row p-1 rounded-xl border"
          style={{
            backgroundColor: isDark ? 'rgba(15, 23, 42, 0.85)' : '#E2E8F0',
            borderColor: isDark ? 'rgba(56, 189, 248, 0.18)' : '#CBD5E1',
          }}
        >
          {(['front', 'back'] as BodyView[]).map((tabView) => {
            const active = view === tabView;
            const count = tabView === 'front' ? viewIssueSummary.frontCount : viewIssueSummary.backCount;
            const maxSev = tabView === 'front' ? viewIssueSummary.frontMaxSev : viewIssueSummary.backMaxSev;
            const dotColor = maxSev >= 4 ? '#EF4444' : maxSev >= 2 ? '#F97316' : '#F59E0B';

            return (
              <TouchableOpacity
                key={tabView}
                onPress={() => {
                  Haptics.selectionAsync();
                  setView(tabView);
                }}
                className="flex-row items-center gap-1.5 px-4 py-1.5 rounded-lg"
                style={
                  active
                    ? {
                        backgroundColor: isDark ? 'rgba(14, 165, 233, 0.20)' : '#FFFFFF',
                        borderWidth: 1,
                        borderColor: isDark ? 'rgba(56, 189, 248, 0.45)' : '#BAE6FD',
                      }
                    : { borderWidth: 1, borderColor: 'transparent' }
                }
              >
                <Text
                  className="text-xs font-bold"
                  style={{
                    color: active
                      ? isDark
                        ? '#38BDF8'
                        : '#0284C7'
                      : isDark
                      ? '#94A3B8'
                      : '#64748B',
                  }}
                >
                  {tabView === 'front' ? t('bodyMap.front') : t('bodyMap.back')}
                </Text>
                {count > 0 && (
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: dotColor,
                    }}
                  />
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Interactive Cardiovascular Strain Alert Chip */}
      {cardioStrain.strainLevel !== 'none' && (
        <TouchableOpacity
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setShowCardioModal(true);
          }}
          className={`flex-row items-center gap-1.5 px-3 py-1.5 rounded-xl mb-3 border self-stretch justify-between ${
            cardioStrain.strainLevel === 'high'
              ? 'bg-red-500/10 border-red-500/30'
              : cardioStrain.strainLevel === 'elevated'
              ? 'bg-amber-500/10 border-amber-500/30'
              : 'bg-yellow-500/10 border-yellow-500/30'
          }`}
        >
          <View className="flex-row items-center gap-2 flex-1 mr-2">
            <View
              className="w-2 h-2 rounded-full"
              style={{
                backgroundColor:
                  cardioStrain.strainLevel === 'high'
                    ? '#EF4444'
                    : cardioStrain.strainLevel === 'elevated'
                    ? '#F59E0B'
                    : '#EAB308',
              }}
            />
            <Text
              className="text-xs font-bold flex-1"
              numberOfLines={1}
              style={{
                color:
                  cardioStrain.strainLevel === 'high'
                    ? '#EF4444'
                    : cardioStrain.strainLevel === 'elevated'
                    ? '#F59E0B'
                    : '#EAB308',
              }}
            >
              {cardioStrain.headline}
            </Text>
          </View>
          <View className="flex-row items-center gap-1">
            {cardioStrain.rhrDelta !== null && (
              <Text className="text-[10px] text-theme-muted font-bold">
                {cardioStrain.rhrDelta >= 0 ? `+${cardioStrain.rhrDelta}` : cardioStrain.rhrDelta} bpm
              </Text>
            )}
            <Ionicons name="chevron-forward" size={13} color="#94A3B8" />
          </View>
        </TouchableOpacity>
      )}

      {/* Full-Width Blueprint HUD Stage */}
      <View
        className="w-full rounded-2xl relative items-center justify-center overflow-hidden py-3 px-2"
        style={{
          backgroundColor: stageBg,
          borderWidth: 1,
          borderColor: stageBorder,
        }}
      >
        {/* Edge-to-Edge Blueprint Coordinate Grid */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%" viewBox="0 0 320 380" preserveAspectRatio="none">
            {GRID_COLS.map((gx) => (
              <Line
                key={`v_${gx}`}
                x1={gx}
                y1={0}
                x2={gx}
                y2={380}
                stroke={gridColor}
                strokeWidth={gx === 160 ? 0.9 : 0.6}
                opacity={gx === 160 ? (isDark ? 0.14 : 0.15) : isDark ? 0.07 : 0.08}
              />
            ))}
            {GRID_ROWS.map((gy) => (
              <Line
                key={`h_${gy}`}
                x1={0}
                y1={gy}
                x2={320}
                y2={gy}
                stroke={gridColor}
                strokeWidth={gy === 168 ? 0.9 : 0.6}
                opacity={gy === 168 ? (isDark ? 0.14 : 0.15) : isDark ? 0.07 : 0.08}
              />
            ))}
          </Svg>
        </View>

        {/* Anatomical Vector Figure (768 x 1344 viewBox) */}
        <Pressable
          onPress={(e) => {
            const { locationX, locationY } = e.nativeEvent;
            const svgX = (locationX / canvasWidth) * BODY_VIEWBOX_WIDTH;
            const svgY = (locationY / canvasHeight) * BODY_VIEWBOX_HEIGHT;
            const detectedPart = getBodyPartFromCoordinates(svgX, svgY, view, effectiveGender);
            if (detectedPart) {
              handlePress(detectedPart);
            }
          }}
          style={{ width: canvasWidth, height: canvasHeight }}
        >
          <Svg
            key={`body_svg_${effectiveGender}_${view}`}
            width={canvasWidth}
            height={canvasHeight}
            viewBox={`0 0 ${BODY_VIEWBOX_WIDTH} ${BODY_VIEWBOX_HEIGHT}`}
          >
            {/* 1. Continuous Outer Body Contour + Inner Body Silhouette */}
            <Path d={modelSpec.outerContour} fill={outerContourColor} fillOpacity={isDark ? 0.88 : 0.72} />
            {modelSpec.innerBase.map((baseD, idx) => (
              <Path key={`base_${idx}`} d={baseD} fill={innerBaseColor} />
            ))}

            {/* 2. Anatomical Muscle & Extremity Polygons */}
            <G id="body">
              {(modelSpec.elements as BodyElement[]).map((el, idx) => {
                const style = getPartStyle(el.id, el.extremity);
                const elementKey = `${effectiveGender}_${view}_${el.id}_${idx}`;

                if (el.type === 'ellipse') {
                  return (
                    <Ellipse
                      key={elementKey}
                      id={el.id}
                      cx={el.cx}
                      cy={el.cy}
                      rx={el.rx}
                      ry={el.ry}
                      fill={style.fill}
                      fillOpacity={style.fillOpacity}
                      stroke={style.stroke}
                      strokeWidth={style.strokeWidth}
                      strokeOpacity={style.strokeOpacity}
                      strokeLinejoin="round"
                      onPress={() => handlePress(el.id)}
                    />
                  );
                }

                return (
                  <Path
                    key={elementKey}
                    id={el.id}
                    d={el.d}
                    transform={el.transform || undefined}
                    fill={style.fill}
                    fillOpacity={style.fillOpacity}
                    stroke={style.stroke}
                    strokeWidth={style.strokeWidth}
                    strokeOpacity={style.strokeOpacity}
                    strokeLinejoin="round"
                    onPress={() => handlePress(el.id)}
                  />
                );
              })}
            </G>

            {/* 3. Concentric Radar Target Rings on Active Niggles */}
            {visibleRadarTargets.map((target, idx) => {
              const isPrimary = idx === 0;
              const edgeX = target.cx >= 383 ? BODY_VIEWBOX_WIDTH - 12 : 12;
              return (
                <G
                  key={`radar_${target.key}`}
                  onPress={() => handlePress(target.partId)}
                >
                  <Circle
                    cx={target.cx}
                    cy={target.cy}
                    r={isPrimary ? 92 : 68}
                    fill={target.color}
                    fillOpacity={isDark ? 0.11 : 0.09}
                    stroke={target.color}
                    strokeWidth={2.4}
                    strokeOpacity={0.38}
                  />
                  <Circle
                    cx={target.cx}
                    cy={target.cy}
                    r={isPrimary ? 56 : 42}
                    fill={target.color}
                    fillOpacity={isDark ? 0.16 : 0.13}
                    stroke={target.color}
                    strokeWidth={3.0}
                    strokeOpacity={0.68}
                  />
                  {isPrimary && !isCompact && (
                    <Line
                      x1={target.cx}
                      y1={target.cy}
                      x2={edgeX}
                      y2={target.cy}
                      stroke={target.color}
                      strokeWidth={2.6}
                      strokeOpacity={0.65}
                    />
                  )}
                  <Circle
                    cx={target.cx}
                    cy={target.cy}
                    r={11}
                    fill={target.color}
                    stroke="#FFFFFF"
                    strokeWidth={3.2}
                  />
                </G>
              );
            })}

            {/* 4. Cardio Strain Pulse Marker on Front View */}
            {cardioStrain.strainLevel !== 'none' && view === 'front' && (
              <G
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  setShowCardioModal(true);
                }}
              >
                <Circle
                  cx="383"
                  cy="326"
                  r="48"
                  fill={cardioStrain.strainLevel === 'high' ? '#EF4444' : '#F59E0B'}
                  fillOpacity={0.16}
                  stroke={cardioStrain.strainLevel === 'high' ? '#EF4444' : '#F59E0B'}
                  strokeWidth="3.5"
                  strokeDasharray="8 6"
                />
                <Circle
                  cx="383"
                  cy="326"
                  r="14"
                  fill={cardioStrain.strainLevel === 'high' ? '#EF4444' : '#F59E0B'}
                  stroke="#FFFFFF"
                  strokeWidth="3"
                />
              </G>
            )}
          </Svg>
        </Pressable>

        {/* Floating HUD Niggle Callout Badge (matches Gemini mockup) */}
        {calloutOverlay && (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => handlePress(calloutOverlay.target.partId)}
            style={{
              position: 'absolute',
              top: calloutOverlay.top,
              ...(calloutOverlay.side === 'right' ? { right: 8 } : { left: 8 }),
              maxWidth: 122,
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.95)',
              borderColor: calloutOverlay.target.color,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 9,
              paddingVertical: 6,
              shadowColor: '#000',
              shadowOpacity: isDark ? 0.45 : 0.12,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 2 },
              elevation: 4,
            }}
          >
            <Text
              numberOfLines={2}
              style={{
                fontSize: 11,
                fontWeight: '800',
                color: isDark ? '#F8FAFC' : '#0F172A',
                lineHeight: 14,
              }}
            >
              {calloutOverlay.target.label}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 10,
                fontWeight: '700',
                color: calloutOverlay.target.color,
                marginTop: 1,
              }}
            >
              {formatSeverityText(calloutOverlay.target.severity)}
            </Text>
          </TouchableOpacity>
        )}

        {/* Status Heatmap Color Legend: Fresh (Green) -> Fatigued (Amber) -> Injured (Red) */}
        {!isExerciseMode && (
          <View className="items-center mt-2.5 px-2">
            <View className="flex-row items-center justify-center gap-x-4 flex-wrap">
              <View className="flex-row items-center gap-x-1.5">
                <View className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                <Text className="text-[11px] font-semibold text-theme-muted">{t('bodyMap.fresh')}</Text>
              </View>
              <View className="flex-row items-center gap-x-1.5">
                <View className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
                <Text className="text-[11px] font-semibold text-theme-muted">{t('bodyMap.fatigued')}</Text>
              </View>
              <View className="flex-row items-center gap-x-1.5">
                <View className="w-2.5 h-2.5 rounded-full bg-[#EF4444]" />
                <Text className="text-[11px] font-semibold text-theme-muted">{t('bodyMap.injured')}</Text>
              </View>
              {cardioStrain.strainLevel !== 'none' && (
                <TouchableOpacity
                  onPress={() => setShowCardioModal(true)}
                  className="flex-row items-center gap-x-1.5"
                >
                  <Ionicons
                    name="heart"
                    size={11}
                    color={cardioStrain.strainLevel === 'high' ? '#EF4444' : '#F59E0B'}
                  />
                  <Text
                    className="text-[11px] font-bold"
                    style={{ color: cardioStrain.strainLevel === 'high' ? '#EF4444' : '#F59E0B' }}
                  >
                    {t('bodyMap.cardioLoad')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <Text className="text-[11px] text-theme-muted/80 mt-1.5 font-medium text-center">
              {t('bodyMap.tapHint')}
            </Text>
          </View>
        )}
      </View>

      {/* Cardiovascular Strain Diagnostic Bottom Sheet */}
      <BottomSheetModal
        visible={showCardioModal}
        onClose={() => setShowCardioModal(false)}
        showHandle={true}
        header={
          <View className="flex-row items-center gap-3 pb-3 mb-3 border-b border-theme-border/60">
            <View
              className="w-10 h-10 rounded-2xl items-center justify-center"
              style={{
                backgroundColor:
                  cardioStrain.strainLevel === 'high'
                    ? '#EF444420'
                    : cardioStrain.strainLevel === 'elevated'
                    ? '#F59E0B20'
                    : '#EAB30820',
              }}
            >
              <Ionicons
                name="heart"
                size={22}
                color={
                  cardioStrain.strainLevel === 'high'
                    ? '#EF4444'
                    : cardioStrain.strainLevel === 'elevated'
                    ? '#F59E0B'
                    : '#EAB308'
                }
              />
            </View>
            <View className="flex-1">
              <Text className="text-base font-extrabold text-theme-text">
                {cardioStrain.headline}
              </Text>
              <Text className="text-xs text-theme-muted font-medium">
                {t('bodyMap.cardioSubtitle')}
              </Text>
            </View>
          </View>
        }
      >
        <View className="p-1">
          {/* Metric Tiles (Resting HR & HRV SDNN) */}
          <View className="flex-row gap-3 mb-4">
            <View className="flex-1 bg-slate-800/40 p-3.5 rounded-2xl border border-slate-700/40">
              <Text className="text-[11px] text-theme-muted font-bold uppercase tracking-wider">
                {t('bodyMap.restingHr')}
              </Text>
              <View className="flex-row items-baseline gap-1 my-1">
                <Text className="text-2xl font-black text-theme-text">
                  {cardioStrain.restingHr ?? '--'}
                </Text>
                <Text className="text-xs text-theme-muted font-bold">bpm</Text>
              </View>
              {cardioStrain.rhrDelta !== null && (
                <Text
                  className="text-xs font-bold"
                  style={{
                    color:
                      cardioStrain.rhrDelta > 3
                        ? '#F59E0B'
                        : cardioStrain.rhrDelta < 0
                        ? '#10B981'
                        : '#38BDF8',
                  }}
                >
                  {cardioStrain.rhrDelta >= 0 ? `▲ +${cardioStrain.rhrDelta}` : `▼ ${cardioStrain.rhrDelta}`} {t('bodyMap.bpmVs7d')}
                </Text>
              )}
            </View>

            <View className="flex-1 bg-slate-800/40 p-3.5 rounded-2xl border border-slate-700/40">
              <Text className="text-[11px] text-theme-muted font-bold uppercase tracking-wider">
                HRV (SDNN)
              </Text>
              <View className="flex-row items-baseline gap-1 my-1">
                <Text className="text-2xl font-black text-theme-text">
                  {cardioStrain.hrv ?? '--'}
                </Text>
                <Text className="text-xs text-theme-muted font-bold">ms</Text>
              </View>
              {cardioStrain.hrvDelta !== null && (
                <Text
                  className="text-xs font-bold"
                  style={{
                    color:
                      cardioStrain.hrvDelta < -6
                        ? '#F87171'
                        : cardioStrain.hrvDelta > 5
                        ? '#10B981'
                        : '#38BDF8',
                  }}
                >
                  {cardioStrain.hrvDelta >= 0 ? `▲ +${cardioStrain.hrvDelta}` : `▼ ${cardioStrain.hrvDelta}`} {t('bodyMap.msVs7d')}
                </Text>
              )}
            </View>
          </View>

          {/* Diagnostic Explanation */}
          <View className="bg-theme-inset/70 p-3.5 rounded-2xl mb-4 border border-theme-border/50">
            <Text className="text-xs font-bold text-theme-text mb-1">
              {t('bodyMap.recoveryInsight')}
            </Text>
            <Text className="text-xs text-theme-muted leading-relaxed">
              {cardioStrain.description}
            </Text>
          </View>

          {/* Actionable Coach Recommendation */}
          <View className="bg-theme-accent/10 p-3.5 rounded-2xl border border-theme-accent/25 mb-4">
            <View className="flex-row items-center gap-2 mb-1">
              <Ionicons name="sparkles" size={14} color={Colors[isDark ? 'dark' : 'light'].tint} />
              <Text className="text-xs font-bold text-theme-accent">
                {t('bodyMap.coachRecommendation')}
              </Text>
            </View>
            <Text className="text-xs text-theme-text font-medium leading-relaxed">
              {cardioStrain.actionAdvice}
            </Text>
          </View>

          {/* Close Button */}
          <TouchableOpacity
            onPress={() => setShowCardioModal(false)}
            className="w-full py-3 bg-theme-accent-strong rounded-xl items-center justify-center mt-1"
          >
            <Text className="text-white font-bold text-sm">{t('bodyMap.understood')}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </View>
  );
};
