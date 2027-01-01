import { SheetSurface, SHEET_BACKDROP } from '@/components/ui/SheetSurface';
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  ScrollView,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ScalePressable } from '../ui/ScalePressable';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { recurringTrainingsApi } from '../../services/apiServices';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const QUICK_ACTIVITIES = [
  { key: 'runClub', title: 'Run Club', sport: 'Run', defaultMins: 60, intensity: 'moderate' },
  { key: 'gym', title: 'Gym', sport: 'Strength', defaultMins: 60, intensity: 'moderate' },
  { key: 'fieldHockey', title: 'Field Hockey', sport: 'Hockey', defaultMins: 90, intensity: 'hard' },
  { key: 'spinning', title: 'Spinning Class', sport: 'Spinning', defaultMins: 45, intensity: 'moderate' },
  { key: 'tennis', title: 'Tennis Match', sport: 'Tennis', defaultMins: 60, intensity: 'moderate' },
  { key: 'football', title: 'Football / Soccer', sport: 'Soccer', defaultMins: 90, intensity: 'hard' },
  { key: 'padel', title: 'Padel Match', sport: 'Padel', defaultMins: 60, intensity: 'moderate' },
  { key: 'pilates', title: 'Pilates / Core', sport: 'Strength', defaultMins: 50, intensity: 'easy' },
  { key: 'yoga', title: 'Yoga Flow', sport: 'CrossTraining', defaultMins: 60, intensity: 'easy' },
  { key: 'crossfit', title: 'CrossFit / WOD', sport: 'Strength', defaultMins: 60, intensity: 'hard' },
  { key: 'swimClub', title: 'Swim Club / Masters', sport: 'Swim', defaultMins: 60, intensity: 'moderate' },
];

const DURATIONS = [30, 45, 60, 75, 90, 105, 120];
const INTENSITIES: Array<'easy' | 'moderate' | 'hard'> = ['easy', 'moderate', 'hard'];

/** Adds a fixed weekly session (club hockey, run club): Profile > Training and onboarding (ROO-70). */
export const RecurringTrainingSheet: React.FC<{
  visible: boolean;
  onClose: () => void;
  onSaved: (day: string) => void;
}> = ({ visible, onClose, onSaved }) => {
  const theme = useTheme();
  const { t } = useLanguage();

  const [title, setTitle] = useState('');
  const [sport, setSport] = useState('Other');
  const [selectedDay, setSelectedDay] = useState('Tue');
  const [durationMins, setDurationMins] = useState(60);
  const [intensity, setIntensity] = useState<'easy' | 'moderate' | 'hard'>('moderate');
  const [startTime, setStartTime] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setTitle('');
    setSport('Other');
    setSelectedDay('Tue');
    setDurationMins(60);
    setIntensity('moderate');
    setStartTime('');
  }, [visible]);

  const handleSelectQuick = (item: typeof QUICK_ACTIVITIES[0]) => {
    Haptics.selectionAsync();
    setTitle(t(`recurringQuick.${item.key}`, item.title));
    setSport(item.sport);
    setDurationMins(item.defaultMins);
    setIntensity(item.intensity as any);
  };

  const handleSaveActivity = async () => {
    if (!title.trim()) {
      Alert.alert(t('recurringQuick.titleRequired'), t('recurringQuick.titleRequiredBody'));
      return;
    }

    setSavingNew(true);
    try {
      await recurringTrainingsApi.saveRecurringTraining({
        title: title.trim(),
        sport: sport || 'Other',
        day_of_week: selectedDay,
        duration_minutes: durationMins,
        intensity: intensity,
        start_time: startTime.trim(),
        is_active: 1,
      });

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
      onSaved(selectedDay);
    } catch (err: any) {
      console.error('Failed to save recurring training:', err);
      Alert.alert(t('benchmarkPresets.saveFailedTitle'), err.message || t('recurringQuick.saveFailed'));
    } finally {
      setSavingNew(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={onClose}
    >
      <View className="flex-1 justify-end" style={{ backgroundColor: SHEET_BACKDROP }}>
        <SheetSurface padBottom={16} className="p-5 max-h-[85%]">
          {/* Header */}
          <View className="flex-row items-center justify-between pb-3 border-b border-theme-border/40">
            <View className="flex-row items-center gap-x-2">
              <Ionicons name="add-circle" size={20} color={theme.tint} />
              <Text className="text-base font-bold text-theme-text font-rajdhani">
                {t('recurring.addActivity')}
              </Text>
            </View>
            <ScalePressable
              onPress={onClose}
              activeScale={0.9}
              haptic="light"
              className="p-1"
            >
              <Ionicons name="close" size={20} color={theme.textSecondary} />
            </ScalePressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} className="pt-3">
            {/* Quick Presets */}
            <Text className="text-xs font-bold text-theme-muted mb-1.5">
              {t('recurring.quickSuggestions')}
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-3.5">
              <View className="flex-row gap-x-1.5">
                {QUICK_ACTIVITIES.map((qa, i) => (
                  <ScalePressable
                    key={i}
                    onPress={() => handleSelectQuick(qa)}
                    activeScale={0.94}
                    haptic="selection"
                    className="px-3 py-1.5 bg-theme-bg rounded-lg border border-theme-border/60"
                  >
                    <Text className="text-xs text-theme-text font-medium">{t(`recurringQuick.${qa.key}`, qa.title)}</Text>
                  </ScalePressable>
                ))}
              </View>
            </ScrollView>

            {/* Title Input */}
            <Text className="text-xs font-bold text-theme-muted mb-1">
              {t('recurring.activityName')}
            </Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder={t('recurring.activityNamePlaceholder')}
              placeholderTextColor={theme.textSecondary}
              className="bg-theme-bg rounded-xl p-3 text-xs text-theme-text font-bold border border-theme-border/60 mb-3.5"
            />

            {/* Day of Week */}
            <Text className="text-xs font-bold text-theme-muted mb-1.5">
              {t('recurring.dayOfWeek')}
            </Text>
            <View className="flex-row justify-between mb-3.5">
              {DAYS.map((d) => {
                const isSel = selectedDay === d;
                const dayKey = `days.${d.toLowerCase()}Short` as any;
                const dayLabel = t(dayKey) || d;
                return (
                  <ScalePressable
                    key={d}
                    onPress={() => setSelectedDay(d)}
                    activeScale={0.92}
                    haptic="selection"
                    className={`px-2.5 py-2 rounded-xl border ${
                      isSel
                        ? 'bg-theme-accent/15 border-theme-accent'
                        : 'bg-theme-bg border-theme-border/60'
                    }`}
                  >
                    <Text className={`text-xs font-bold ${isSel ? 'text-theme-accent' : 'text-theme-text'}`}>
                      {dayLabel}
                    </Text>
                  </ScalePressable>
                );
              })}
            </View>

            {/* Duration */}
            <Text className="text-xs font-bold text-theme-muted mb-1.5">
              {t('recurring.duration')}
            </Text>
            <View className="flex-row flex-wrap gap-1.5 mb-3.5">
              {DURATIONS.map((dur) => {
                const isSel = durationMins === dur;
                return (
                  <TouchableOpacity
                    key={dur}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setDurationMins(dur);
                    }}
                    activeOpacity={0.8}
                    className={`px-3 py-1.5 rounded-lg border ${
                      isSel
                        ? 'bg-theme-accent/15 border-theme-accent'
                        : 'bg-theme-bg border-theme-border/60'
                    }`}
                  >
                    <Text className={`text-xs font-bold ${isSel ? 'text-theme-accent' : 'text-theme-text'}`}>
                      {dur} min
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Intensity */}
            <Text className="text-xs font-bold text-theme-muted mb-1.5">
              {t('recurring.estimatedIntensity')}
            </Text>
            <View className="flex-row gap-2 mb-3.5">
              {INTENSITIES.map((lvl) => {
                const isSel = intensity === lvl;
                return (
                  <TouchableOpacity
                    key={lvl}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setIntensity(lvl);
                    }}
                    activeOpacity={0.8}
                    className={`flex-1 py-2 rounded-xl border items-center ${
                      isSel
                        ? 'bg-theme-accent/15 border-theme-accent'
                        : 'bg-theme-bg border-theme-border/60'
                    }`}
                  >
                    <Text className={`text-xs font-bold ${isSel ? 'text-theme-accent' : 'text-theme-text'}`}>
                      {t(`workoutDetail.${lvl}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Optional Start Time */}
            <Text className="text-xs font-bold text-theme-muted mb-1">
              {t('recurring.startTime')}
            </Text>
            <TextInput
              value={startTime}
              onChangeText={setStartTime}
              placeholder={t('recurringQuick.timePlaceholder')}
              placeholderTextColor={theme.textSecondary}
              className="bg-theme-bg rounded-xl p-3 text-xs text-theme-text font-bold border border-theme-border/60 mb-5"
            />

            {/* Save Button */}
            <ScalePressable
              onPress={handleSaveActivity}
              disabled={savingNew}
              activeScale={0.96}
              haptic="selection"
              className={`w-full py-3.5 bg-theme-accent-strong rounded-xl items-center justify-center shadow-md mb-6 ${
                savingNew ? 'opacity-50' : ''
              }`}
            >
              {savingNew ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-bold text-xs">
                  {t('recurring.saveActivity')}
                </Text>
              )}
            </ScalePressable>
          </ScrollView>
        </SheetSurface>
      </View>
    </Modal>
  );
};
