import { useTheme } from '@/hooks/use-theme';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { goalsStorage } from '../../services/storage';
import { useUser } from '../../context/UserStore';
import { useLanguage } from '../../context/LanguageContext';
import { gamificationApi, userApi } from '../../services/apiServices';
import { Card } from '../ui/Card';
import { ScalePressable } from '../ui/ScalePressable';
import { EventDatePickerSheet } from '../ui/EventDatePickerSheet';
import { useSeason } from '../../context/SeasonStore';
import { EventType } from '../../types/season';
import { distanceChoices, pickedDistance, raceHints, RaceSuggestion } from '../../utils/racePick';
import { RaceNameField } from '../goal/RaceNameField';

export interface MilestoneRow {
  id: string;
  isARace: boolean; // Primary (Main) vs Secondary
  goalType: 'race' | 'physiological'; // Goal type: Race / Physiological
  eventName: string;
  eventDate: string; // YYYY-MM-DD
  targetMode: 'finish' | 'time'; // Target mode for race
  targetValue: string; // e.g. "03:45:00" for time goal
  targetWeight: string; // e.g. "72" for weight
  targetVo2max: string; // e.g. "55" for vo2max
  eventType: EventType | ''; // '' = detected from the name on the server
}

// Auto-calculate Target CTL based on Event Title and Distance Keywords
export function calculateTargetCTL(eventName: string): number {
  const name = (eventName || '').toLowerCase();

  if (name.includes('140.6') || name.includes('full ironman') || (name.includes('ironman') && !name.includes('half') && !name.includes('70.3'))) {
    return 130;
  }
  if (name.includes('70.3') || name.includes('half ironman') || name.includes('middle distance')) {
    return 95;
  }
  if (name.includes('marathon') || name.includes('42.2') || name.includes('42k') || name.includes('42 km')) {
    return 90;
  }
  if (name.includes('half marathon') || name.includes('21.1') || name.includes('21k') || name.includes('21 km') || name.includes('half')) {
    return 70;
  }
  if (name.includes('olympic') || name.includes('standard') || name.includes('10k') || name.includes('10 km')) {
    return 50;
  }
  if (name.includes('sprint') || name.includes('5k') || name.includes('5 km') || name.includes('park run') || name.includes('parkrun')) {
    return 35;
  }

  return 70; // Default target CTL
}

export interface GoalsTabProps {
  onDone?: () => void;
  onSaved?: () => void;
}

export const GoalsTab: React.FC<GoalsTabProps> = ({ onDone, onSaved }) => {
  const theme = useTheme();
  const { user, refreshUser } = useUser();
  const { refresh: refreshSeason } = useSeason();
  const { t, language } = useLanguage();

  const [guideExpanded, setGuideExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [activeMilestoneId, setActiveMilestoneId] = useState<string | null>(null);
  const [pickerInitialDate, setPickerInitialDate] = useState<string>('');

  const [milestones, setMilestones] = useState<MilestoneRow[]>([]);
  // Races picked from the list, per goal. dateSet: the date shown is right for that race.
  const [picks, setPicks] = useState<Record<string, { race: RaceSuggestion; dateSet: boolean }>>({});
  // Autosave: only persist after the athlete actually changed something (not after loading)
  const dirtyRef = useRef(false);
  const markDirty = () => {
    dirtyRef.current = true;
  };

  useEffect(() => {
    let isMounted = true;
    setMilestones([]);

    if (!user?.id) {
      return;
    }

    const loadMilestones = async () => {
      try {
        const cached = await goalsStorage.getGoals(user.id);
        if (cached && isMounted && Array.isArray(cached) && cached.length > 0) {
          setMilestones(
            cached.map((m: any) => ({
              id: m.id?.toString() || Date.now().toString() + Math.random(),
              isARace: m.is_main === 1 || Boolean(m.isARace),
              goalType: (m.goal_type || m.goalType || 'race') as 'race' | 'physiological',
              eventName: m.name || m.eventName || '',
              eventDate: m.date || m.eventDate || new Date().toISOString().split('T')[0],
              targetMode: (m.target_mode || m.targetMode || 'finish') as 'finish' | 'time',
              targetValue: m.target_value || m.targetValue || '',
              targetWeight: m.target_weight ? m.target_weight.toString() : m.targetWeight ? m.targetWeight.toString() : '',
              targetVo2max: m.target_vo2max ? m.target_vo2max.toString() : m.targetVo2max ? m.targetVo2max.toString() : '',
              eventType: (m.event_type || m.eventType || '') as EventType | '',
            }))
          );
        }
      } catch (_) {}

      try {
        const rows = await gamificationApi.getMilestones();
        if (isMounted && rows && rows.length > 0) {
          const mapped = rows.map((m: any) => ({
            id: m.id?.toString() || Date.now().toString() + Math.random(),
            isARace: m.is_main === 1,
            goalType: (m.goal_type || m.goalType || 'race') as 'race' | 'physiological',
            eventName: m.name || '',
            eventDate: m.date || new Date().toISOString().split('T')[0],
            targetMode: (m.target_mode || 'finish') as 'finish' | 'time',
            targetValue: m.target_value || '',
            targetWeight: m.target_weight ? m.target_weight.toString() : '',
            targetVo2max: m.target_vo2max ? m.target_vo2max.toString() : '',
            eventType: (m.event_type || '') as EventType | '',
          }));
          setMilestones(mapped);
          await goalsStorage.setGoals(rows, user.id);
          return;
        }
      } catch (err) {
        console.log('Failed to fetch milestones from server, fallback to user profile:', err);
      }

      // Check if user has an actual profile fallback goal (with non-empty name or real weight/vo2max)
      const hasEventGoal = Boolean(user?.target_event && user.target_event.trim().length > 0);
      const hasPhysGoal = Boolean(
        (user?.target_weight && Number(user.target_weight) > 0) ||
        (user?.target_vo2max && Number(user.target_vo2max) > 0)
      );

      if (isMounted && (hasEventGoal || hasPhysGoal)) {
        const isPhys = hasPhysGoal || (user as any)?.goal_type === 'physiological' || (user as any)?.goalType === 'physiological';
        const fallback = [
          {
            id: '1',
            isARace: true,
            goalType: (isPhys ? 'physiological' : 'race') as 'race' | 'physiological',
            eventName: user?.target_event || (isPhys ? t('seasonPlan.healthGoal') : ''),
            eventDate: user?.event_date || new Date().toISOString().split('T')[0],
            targetMode: (((user as any)?.target_mode || (user as any)?.targetMode || 'finish') as 'finish' | 'time'),
            targetValue: (user as any)?.target_value || (user as any)?.targetValue || '',
            targetWeight: (user as any)?.target_weight ? (user as any).target_weight.toString() : (user as any)?.targetWeight ? (user as any).targetWeight.toString() : '',
            targetVo2max: (user as any)?.target_vo2max ? (user as any).target_vo2max.toString() : (user as any)?.targetVo2max ? (user as any).targetVo2max.toString() : '',
            eventType: '' as EventType | '',
          },
        ];
        setMilestones(fallback);
        await goalsStorage.setGoals(fallback, user.id);
      } else if (isMounted) {
        // Explicitly clear milestones and storage when server has 0 rows and user has no profile target!
        setMilestones([]);
        await goalsStorage.setGoals([], user.id);
      }
    };

    loadMilestones();
    return () => {
      isMounted = false;
    };
  }, [user?.id]);

  const handleAddMilestone = () => {
    Haptics.selectionAsync();
    const newRow: MilestoneRow = {
      id: Date.now().toString(),
      isARace: milestones.length === 0,
      goalType: 'race',
      eventName: '',
      eventDate: '',
      targetMode: 'finish',
      targetValue: '',
      targetWeight: '',
      targetVo2max: '',
      eventType: '',
    };
    setMilestones((prev) => [...prev, newRow]);
  };

  const handleRemoveMilestone = (id: string) => {
    Haptics.selectionAsync();
    setMilestones((prev) => prev.filter((m) => m.id !== id));
    markDirty();
  };

  const handleToggleARace = (id: string) => {
    Haptics.selectionAsync();
    markDirty();
    setMilestones((prev) =>
      prev.map((m) => ({
        ...m,
        isARace: m.id === id,
      }))
    );
  };

  const handleUpdateMilestone = (id: string, field: keyof MilestoneRow, value: any) => {
    markDirty();
    setMilestones((prev) =>
      prev.map((m) => (m.id === id ? { ...m, [field]: value } : m))
    );
  };

  const handlePickRace = (id: string, race: RaceSuggestion) => {
    Haptics.selectionAsync();
    markDirty();
    setPicks((prev) => ({ ...prev, [id]: { race, dateSet: Boolean(race.date) } }));
    setMilestones((prev) =>
      prev.map((m) =>
        m.id === id
          ? { ...m, eventName: race.name, eventDate: race.date || m.eventDate, eventType: pickedDistance(race) }
          : m
      )
    );
  };

  const handleRaceNameChange = (id: string, name: string) => {
    const wasPicked = Boolean(picks[id]);
    if (wasPicked) setPicks(({ [id]: _, ...rest }) => rest);
    markDirty();
    // Another name can be another distance. The date stays: a goal without one is not saved,
    // so clearing it here would remove the goal while the athlete is typing.
    setMilestones((prev) =>
      prev.map((m) => (m.id === id ? { ...m, eventName: name, eventType: wasPicked ? '' : m.eventType } : m))
    );
  };

  const handleOpenDatePicker = (milestone: MilestoneRow) => {
    Haptics.selectionAsync();
    setActiveMilestoneId(milestone.id);
    setPickerInitialDate(milestone.eventDate || '');
    setDateModalVisible(true);
  };

  const handleConfirmDate = (dateStr: string) => {
    if (activeMilestoneId) {
      handleUpdateMilestone(activeMilestoneId, 'eventDate', dateStr);
      setPicks((prev) =>
        prev[activeMilestoneId] ? { ...prev, [activeMilestoneId]: { ...prev[activeMilestoneId], dateSet: true } } : prev
      );
    }
  };

  const handleSaveCalendar = async () => {
    setSaving(true);
    setSavedSuccess(false);

    // Only complete goals are saved: a date plus a name (race) or a target (physiological).
    // Rows still being filled in stay on screen and are saved once complete.
    const completeMilestones = milestones.filter(
      (m) =>
        Boolean(m.eventDate) &&
        (m.goalType === 'physiological'
          ? Boolean(m.eventName.trim() || m.targetWeight || m.targetVo2max)
          : Boolean(m.eventName.trim()))
    );

    const payload = completeMilestones.map((m) => ({
      id: m.id,
      name: m.eventName,
      date: m.eventDate,
      target_ctl: calculateTargetCTL(m.eventName),
      is_main: m.isARace ? 1 : 0,
      goal_type: m.goalType,
      target_mode: m.targetMode,
      target_value: m.targetValue,
      target_weight: m.targetWeight ? parseFloat(m.targetWeight) : null,
      target_vo2max: m.targetVo2max ? parseFloat(m.targetVo2max) : null,
      event_type: m.goalType === 'race' && m.eventType ? m.eventType : null,
    }));

    const primaryGoal = completeMilestones.find((m) => m.isARace) || completeMilestones[0];

    try {
      await gamificationApi.saveMilestones(payload);
      await goalsStorage.setGoals(payload, user?.id);

      if (primaryGoal) {
        const calculatedCTL = calculateTargetCTL(primaryGoal.eventName);
        await userApi.updateSettings({
          target_event: primaryGoal.eventName,
          event_date: primaryGoal.eventDate,
          target_ctl: calculatedCTL,
          goal_type: primaryGoal.goalType,
          goalType: primaryGoal.goalType,
          target_weight: primaryGoal.targetWeight ? parseFloat(primaryGoal.targetWeight) : undefined,
          targetWeight: primaryGoal.targetWeight ? parseFloat(primaryGoal.targetWeight) : undefined,
          target_vo2max: primaryGoal.targetVo2max ? parseFloat(primaryGoal.targetVo2max) : undefined,
          targetVo2max: primaryGoal.targetVo2max ? parseFloat(primaryGoal.targetVo2max) : undefined,
          target_mode: primaryGoal.targetMode,
          targetMode: primaryGoal.targetMode,
          target_value: primaryGoal.targetValue,
          targetValue: primaryGoal.targetValue,
          eventType: primaryGoal.goalType === 'race' && primaryGoal.eventType ? primaryGoal.eventType : undefined,
        });
      } else {
        await userApi.updateSettings({
          target_event: '',
          event_date: '',
          target_ctl: 70,
          goal_type: 'race',
          goalType: 'race',
          target_weight: null,
          targetWeight: null,
          target_vo2max: null,
          targetVo2max: null,
          target_mode: 'finish',
          targetMode: 'finish',
          target_value: '',
          targetValue: '',
        });
      }

      await refreshUser();
      refreshSeason();
      if (onSaved) {
        onSaved();
      }
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 2500);
    } catch (err: any) {
      console.error('Failed to save goals & calendar:', err);
    } finally {
      setSaving(false);
    }
  };

  // Debounced autosave after edits (typing, date picks, toggles, removals)
  useEffect(() => {
    if (!dirtyRef.current) return;
    const timer = setTimeout(() => {
      dirtyRef.current = false;
      handleSaveCalendar();
    }, 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [milestones]);

  const formatDateDisplay = (dateStr: string) => {
    if (!dateStr) return t('goals.selectDate');
    try {
      const parts = dateStr.split('-').map(Number);
      if (parts.length === 3) {
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        const localeMap: Record<string, string> = {
          en: 'en-US',
          nl: 'nl-NL',
          de: 'de-DE',
          es: 'es-ES',
          fr: 'fr-FR',
          pt: 'pt-PT',
        };
        return d.toLocaleDateString(localeMap[language] || 'en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
      }
    } catch (e) { }
    return dateStr;
  };

  return (
    <View className="gap-y-6">
      {/* RACE CALENDAR & GOALS CARD */}
      <Card className="p-4 mb-6">
        <View className="flex-row justify-between items-center pb-3 mb-4 border-b border-theme-border/50">
          <View className="flex-row items-center gap-2">
            <View className="w-2.5 h-2.5 rounded-full bg-theme-muted/50" />
            <Text className="text-theme-text font-bold text-sm">{t('goals.goalsAndCalendar')}</Text>
          </View>
          <View className="flex-row items-center gap-2">
            <ScalePressable
              onPress={handleAddMilestone}
              activeScale={0.93}
              haptic="selection"
              className="px-3 py-1.5 bg-theme-accent/10 rounded-lg flex-row items-center"
            >
              <Ionicons name="add" size={14} color={theme.tint} />
              <Text className="text-theme-accent font-bold text-xs ml-1">{t('goals.addGoal')}</Text>
            </ScalePressable>
            {onDone && (
              <ScalePressable
                onPress={() => {
                  Haptics.selectionAsync();
                  onDone();
                }}
                activeScale={0.93}
                className="px-3 py-1.5 bg-theme-accent-strong rounded-lg flex-row items-center gap-1"
              >
                <Ionicons name="checkmark" size={14} color="#FFF" />
                <Text className="text-white font-bold text-xs">{t('common.done', 'Done')}</Text>
              </ScalePressable>
            )}
          </View>
        </View>

        {/* CTL TARGET REFERENCE GUIDE (COLLAPSIBLE) */}
        <TouchableOpacity
          onPress={() => setGuideExpanded(!guideExpanded)}
          activeOpacity={0.8}
          className="p-3 bg-theme-bg rounded-xl mb-4 flex-row items-center justify-between"
        >
          <View className="flex-row items-center flex-1 pr-2">
            <Ionicons name="information-circle-outline" size={18} color={theme.tint} />
            <Text className="text-theme-text font-bold text-xs ml-2">
              {t('goals.ctlGuideTitle')}
            </Text>
          </View>
          <Ionicons
            name={guideExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={theme.textSecondary}
          />
        </TouchableOpacity>

        {guideExpanded && (
          <View className="p-3 bg-theme-bg/60 rounded-xl mb-4 gap-y-2">
            <View className="flex-row flex-wrap gap-2">
              <View className="w-[48%] p-2 rounded-control bg-theme-card">
                <Text className="text-theme-text font-bold text-xs">{t('goalGuide.sprint')}</Text>
                <Text className="text-theme-muted text-xs">{t('goals.targetRange', 'Target fitness: {range}', { range: '30 - 45' })}</Text>
              </View>
              <View className="w-[48%] p-2 rounded-control bg-theme-card">
                <Text className="text-theme-text font-bold text-xs">{t('goalGuide.olympic')}</Text>
                <Text className="text-theme-muted text-xs">{t('goals.targetRange', 'Target fitness: {range}', { range: '45 - 60' })}</Text>
              </View>
              <View className="w-[48%] p-2 rounded-control bg-theme-card">
                <Text className="text-theme-text font-bold text-xs">{t('goalGuide.halfMarathon')}</Text>
                <Text className="text-theme-muted text-xs">{t('goals.targetRange', 'Target fitness: {range}', { range: '60 - 80' })}</Text>
              </View>
              <View className="w-[48%] p-2 rounded-control bg-theme-card">
                <Text className="text-theme-text font-bold text-xs">{t('goalGuide.halfIronman')}</Text>
                <Text className="text-theme-muted text-xs">{t('goals.targetRange', 'Target fitness: {range}', { range: '80 - 110' })}</Text>
              </View>
              <View className="w-[48%] p-2 rounded-control bg-theme-card">
                <Text className="text-theme-text font-bold text-xs">{t('goalGuide.fullMarathon')}</Text>
                <Text className="text-theme-muted text-xs">{t('goals.targetRange', 'Target fitness: {range}', { range: '80 - 100+' })}</Text>
              </View>
              <View className="w-[48%] p-2 rounded-control bg-theme-card">
                <Text className="text-theme-text font-bold text-xs">{t('goalGuide.fullIronman')}</Text>
                <Text className="text-theme-muted text-xs">{t('goals.targetRange', 'Target fitness: {range}', { range: '110 - 150+' })}</Text>
              </View>
            </View>
            <Text className="text-xs text-theme-muted italic mt-1 leading-relaxed">
              {t('goals.ctlGuideFootnote')}
            </Text>
          </View>
        )}

        {/* GOALS LIST */}
        {milestones.length === 0 ? (
          <View className="p-4 bg-theme-bg/60 rounded-xl items-center justify-center my-2">
            <Ionicons name="flag-outline" size={24} color={theme.textSecondary} />
            <Text className="text-theme-text font-bold text-xs mt-2 text-center">
              {t('goals.noGoalsSet')}
            </Text>
            <Text className="text-theme-muted text-xs mt-1 text-center">
              {t('goals.noGoalsSub')}
            </Text>
          </View>
        ) : (
          <View className="gap-y-4">
            {milestones.map((row) => {
              const isRace = row.goalType === 'race';
              const pick = picks[row.id];
              const race = pick?.race ?? null;
              const hints = raceHints(race, pick?.dateSet ? row.eventDate : '', row.eventType);
              return (
                <View
                  key={row.id}
                  className="p-3 bg-theme-bg rounded-xl gap-y-3 border border-theme-border/40"
                >
                  {/* HEADER ROW: MAIN vs SECONDARY BADGE & DELETE BUTTON */}
                  <View className="flex-row items-center justify-between">
                    <TouchableOpacity
                      onPress={() => handleToggleARace(row.id)}
                      className={`px-2.5 py-1 rounded-full flex-row items-center ${row.isARace ? 'bg-theme-accent/20' : 'bg-theme-card'
                        }`}
                    >
                      <Ionicons
                        name={row.isARace ? 'trophy' : 'trophy-outline'}
                        size={12}
                        color={row.isARace ? '#EAB308' : '#8E8E93'}
                      />
                      <Text
                        className={`text-xs font-bold ml-1 ${row.isARace ? 'text-theme-accent' : 'text-theme-muted'
                          }`}
                      >
                        {row.isARace ? t('goals.primaryGoal') : t('goals.secondaryGoal')}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => handleRemoveMilestone(row.id)}
                      className="p-1"
                    >
                      <Ionicons name="trash-outline" size={16} color="#EF4444" />
                    </TouchableOpacity>
                  </View>

                  {/* GOAL TYPE SELECTOR: RACE vs PHYSIOLOGICAL */}
                  <View className="flex-row bg-theme-inset p-1 rounded-xl">
                    <TouchableOpacity
                      onPress={() => handleUpdateMilestone(row.id, 'goalType', 'race')}
                      className={`flex-1 py-1.5 rounded-lg items-center flex-row justify-center ${isRace ? 'bg-theme-card dark:bg-theme-border' : 'bg-transparent'
                        }`}
                    >
                      <Ionicons name="flag-outline" size={13} color={isRace ? theme.text : theme.textSecondary} />
                      <Text className={`text-xs font-bold ml-1.5 ${isRace ? 'text-theme-text' : 'text-theme-muted'}`}>
                        {t('goals.raceGoal')}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => handleUpdateMilestone(row.id, 'goalType', 'physiological')}
                      className={`flex-1 py-1.5 rounded-lg items-center flex-row justify-center ${!isRace ? 'bg-theme-card dark:bg-theme-border' : 'bg-transparent'
                        }`}
                    >
                      <Ionicons name="fitness-outline" size={13} color={!isRace ? theme.text : theme.textSecondary} />
                      <Text className={`text-xs font-bold ml-1.5 ${!isRace ? 'text-theme-text' : 'text-theme-muted'}`}>
                        {t('goals.physiological')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {/* FORM FIELDS BASED ON GOAL TYPE */}
                  <View className="gap-y-3">
                    {isRace ? (
                      /* RACE GOAL FIELDS */
                      <>
                        <View>
                          <Text className="text-xs font-bold text-theme-muted mb-1">
                            {t('goals.raceEventName')}
                          </Text>
                          <RaceNameField
                            value={row.eventName}
                            label={t('goals.raceEventName')}
                            placeholder={t('goals.raceEventPlaceholder')}
                            inputClassName="p-3 border-theme-border/50"
                            formatDate={formatDateDisplay}
                            onChangeText={(val) => handleRaceNameChange(row.id, val)}
                            onPick={(picked) => handlePickRace(row.id, picked)}
                          />
                        </View>

                        {/* EVENT DATE */}
                        <View>
                          <Text className="text-xs font-bold text-theme-muted mb-1">
                            {t('goals.raceDate')}
                          </Text>
                          <TouchableOpacity
                            onPress={() => handleOpenDatePicker(row)}
                            activeOpacity={0.8}
                            className="bg-theme-card rounded-tile p-3 flex-row items-center justify-between border border-theme-border/50"
                          >
                            <Text
                              className={`text-xs font-bold ${row.eventDate ? 'text-theme-text' : 'text-theme-muted'
                                }`}
                            >
                              {formatDateDisplay(row.eventDate)}
                            </Text>
                            <Ionicons name="calendar-outline" size={15} color={theme.tint} />
                          </TouchableOpacity>
                          {hints.includes('noDate') ? (
                            <Text className="text-xs text-theme-muted mt-1">{t('onboarding.raceNoDateHint')}</Text>
                          ) : null}
                          {hints.includes('days') && race?.date && race.lastDay ? (
                            <Text className="text-xs text-theme-muted mt-1">
                              {t('onboarding.raceDaysHint', {
                                from: formatDateDisplay(race.date),
                                to: formatDateDisplay(race.lastDay),
                              })}
                            </Text>
                          ) : null}
                        </View>

                        {/* EVENT TYPE: drives the season plan (phases, taper, long sessions) */}
                        <View>
                          <Text className="text-xs font-bold text-theme-muted mb-1.5">{t('goal.eventTypeLabel')}</Text>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>
                            {distanceChoices(race).map((type) => {
                              const selected = row.eventType === type;
                              return (
                                <TouchableOpacity
                                  key={type}
                                  onPress={() => {
                                    Haptics.selectionAsync();
                                    handleUpdateMilestone(row.id, 'eventType', selected ? '' : type);
                                  }}
                                  activeOpacity={0.8}
                                  className={`px-3 py-1.5 rounded-full border ${selected ? 'bg-theme-accent/15 border-theme-accent' : 'bg-theme-card border-theme-border/60'}`}
                                >
                                  <Text className={`text-xs font-bold ${selected ? 'text-theme-accent' : 'text-theme-text'}`}>
                                    {t(`goal.event_${type.replace('.', '_')}`)}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </ScrollView>
                          {!row.eventType && (
                            <Text className="text-xs text-theme-muted mt-1">
                              {hints.includes('distance') ? t('onboarding.raceDistanceHint') : t('goal.eventTypeAuto')}
                            </Text>
                          )}
                        </View>

                        {/* TARGET SELECTION: FINISH RACE vs TIME GOAL */}
                        <View>
                          <Text className="text-xs font-bold text-theme-muted mb-1.5">
                            {t('goals.raceTarget')}
                          </Text>
                          <View className="flex-row gap-2">
                            <TouchableOpacity
                              onPress={() => handleUpdateMilestone(row.id, 'targetMode', 'finish')}
                              className={`flex-1 p-2.5 rounded-xl border flex-row items-center justify-center ${row.targetMode === 'finish'
                                  ? 'bg-theme-accent/15 border-theme-accent'
                                  : 'bg-theme-card border-theme-border/50'
                                }`}
                            >
                              <Ionicons
                                name="checkmark-circle-outline"
                                size={14}
                                color={row.targetMode === 'finish' ? theme.tint : theme.textSecondary}
                              />
                              <Text
                                className={`text-xs font-bold ml-1.5 ${row.targetMode === 'finish' ? 'text-theme-accent' : 'text-theme-muted'
                                  }`}
                              >
                                {t('goals.finishRace')}
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              onPress={() => handleUpdateMilestone(row.id, 'targetMode', 'time')}
                              className={`flex-1 p-2.5 rounded-xl border flex-row items-center justify-center ${row.targetMode === 'time'
                                  ? 'bg-theme-accent/15 border-theme-accent'
                                  : 'bg-theme-card border-theme-border/50'
                                }`}
                            >
                              <Ionicons
                                name="time-outline"
                                size={14}
                                color={row.targetMode === 'time' ? theme.tint : theme.textSecondary}
                              />
                              <Text
                                className={`text-xs font-bold ml-1.5 ${row.targetMode === 'time' ? 'text-theme-accent' : 'text-theme-muted'
                                  }`}
                              >
                                {t('goals.timeGoal')}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>

                        {/* IF TIME GOAL IS SELECTED */}
                        {row.targetMode === 'time' && (
                          <View>
                            <Text className="text-xs font-bold text-theme-muted mb-1">
                              {t('goals.targetTime')}
                            </Text>
                            <TextInput
                              value={row.targetValue}
                              onChangeText={(val) => handleUpdateMilestone(row.id, 'targetValue', val)}
                              placeholder={t('goals.targetTimePlaceholder')}
                              placeholderTextColor={theme.textSecondary}
                              className="bg-theme-card rounded-control p-3 text-xs text-theme-text font-bold border border-theme-border/50"
                            />
                          </View>
                        )}
                      </>
                    ) : (
                      /* PHYSIOLOGICAL GOAL FIELDS */
                      <>
                        <View>
                          <Text className="text-xs font-bold text-theme-muted mb-1">
                            {t('goals.goalTitle')}
                          </Text>
                          <TextInput
                            value={row.eventName}
                            onChangeText={(val) => handleUpdateMilestone(row.id, 'eventName', val)}
                            placeholder={t('goals.goalTitlePlaceholder')}
                            placeholderTextColor={theme.textSecondary}
                            className="bg-theme-card rounded-control p-3 text-xs text-theme-text font-bold border border-theme-border/50"
                          />
                        </View>

                        <View>
                          <Text className="text-xs font-bold text-theme-muted mb-1">
                            {t('goals.targetDate')}
                          </Text>
                          <TouchableOpacity
                            onPress={() => handleOpenDatePicker(row)}
                            activeOpacity={0.8}
                            className="bg-theme-card rounded-tile p-3 flex-row items-center justify-between border border-theme-border/50"
                          >
                            <Text
                              className={`text-xs font-bold ${row.eventDate ? 'text-theme-text' : 'text-theme-muted'
                                }`}
                            >
                              {formatDateDisplay(row.eventDate)}
                            </Text>
                            <Ionicons name="calendar-outline" size={15} color={theme.tint} />
                          </TouchableOpacity>
                        </View>

                        <View>
                          <Text className="text-xs font-bold text-theme-muted mb-1">
                            {t('goals.goalWeight')}
                          </Text>
                          <TextInput
                            value={row.targetWeight}
                            onChangeText={(val) => handleUpdateMilestone(row.id, 'targetWeight', val)}
                            placeholder="e.g. 72"
                            placeholderTextColor={theme.textSecondary}
                            keyboardType="numeric"
                            className="bg-theme-card rounded-control p-3 text-xs text-theme-text font-bold border border-theme-border/50"
                          />
                        </View>
                      </>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* AUTOSAVE STATUS */}
        {(saving || savedSuccess) && (
          <View className="flex-row items-center justify-center gap-x-1.5 mt-4">
            {saving ? (
              <ActivityIndicator size="small" color={theme.tint} />
            ) : (
              <Ionicons name="checkmark-circle" size={14} color="#22C55E" />
            )}
            <Text className={`text-xs font-bold ${saving ? 'text-theme-muted' : 'text-semantic-success'}`}>
              {saving ? t('goals.savingGoals') : t('goals.goalsSavedSuccess')}
            </Text>
          </View>
        )}

        {onDone && (
          <TouchableOpacity
            onPress={() => {
              Haptics.selectionAsync();
              onDone();
            }}
            className="mt-4 bg-theme-accent-strong py-3 rounded-button items-center justify-center flex-row gap-1.5"
            activeOpacity={0.8}
          >
            <Ionicons name="checkmark" size={16} color="#FFF" />
            <Text className="text-white font-black text-sm font-rajdhani">
              {t('common.done', 'Done')}
            </Text>
          </TouchableOpacity>
        )}
      </Card>

      <EventDatePickerSheet
        visible={dateModalVisible}
        value={pickerInitialDate}
        onClose={() => setDateModalVisible(false)}
        onConfirm={handleConfirmDate}
      />
    </View>
  );
};
