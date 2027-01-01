import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Card } from '../ui/Card';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { recurringTrainingsApi } from '../../services/apiServices';
import { RecurringTraining } from '../../types/user';
import { RecurringTrainingSheet } from './RecurringTrainingSheet';

export const RecurringTrainingsCard: React.FC = () => {
  const theme = useTheme();
  const { t } = useLanguage();

  const [trainings, setTrainings] = useState<RecurringTraining[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    fetchTrainings();
  }, []);

  const fetchTrainings = async () => {
    setLoading(true);
    try {
      const data = await recurringTrainingsApi.getRecurringTrainings();
      if (Array.isArray(data)) {
        setTrainings(data);
      }
    } catch (err: any) {
      console.error('Failed to load recurring trainings:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenAddModal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setModalVisible(true);
  };

  const handleDelete = (item: RecurringTraining) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t('recurring.removePrompt'),
      t('recurring.removeConfirm', { title: item.title }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('benchmarks.remove'),
          style: 'destructive',
          onPress: async () => {
            try {
              await recurringTrainingsApi.deleteRecurringTraining(item.id);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              setTrainings((prev) => prev.filter((t) => t.id !== item.id));
            } catch (err: any) {
              console.error('Failed to delete recurring training:', err);
              Alert.alert(t('common.error'), t('activityDetail.deleteFailed'));
            }
          },
        },
      ]
    );
  };

  const getIntensityBadgeColor = (int?: string) => {
    if (int === 'hard') return 'text-semantic-error bg-semantic-error/15';
    if (int === 'easy') return 'text-semantic-success bg-semantic-success/15';
    return 'text-semantic-warning bg-semantic-warning/15';
  };

  return (
    <Card className="p-4 mb-6">
      <View className="flex-row items-center justify-between pb-2 mb-1 border-b border-theme-border/30">
        <View className="flex-row items-center gap-x-2">
          <Ionicons name="repeat-outline" size={18} color={theme.tint} />
          <Text className="text-sm font-bold text-theme-text font-rajdhani">
            {t('recurring.title')}
          </Text>
        </View>
        <TouchableOpacity
          onPress={handleOpenAddModal}
          activeOpacity={0.7}
          className="px-2.5 py-1 bg-theme-accent/15 rounded-full flex-row items-center gap-x-1"
        >
          <Ionicons name="add" size={13} color={theme.tint} />
          <Text className="text-xs font-bold text-theme-accent">{t('recurring.add')}</Text>
        </TouchableOpacity>
      </View>

      <Text className="text-xs text-theme-muted mb-3">
        {t('recurring.desc')}
      </Text>

      {loading ? (
        <ActivityIndicator size="small" color={theme.tint} className="py-4" />
      ) : trainings.length === 0 ? (
        <View className="p-4 bg-theme-bg rounded-xl items-center border border-theme-border/50 my-1">
          <Ionicons name="calendar-outline" size={24} color={theme.textSecondary} className="mb-1.5 opacity-60" />
          <Text className="text-xs font-bold text-theme-text mb-0.5">{t('recurring.noActivities')}</Text>
          <Text className="text-[11px] text-theme-muted text-center px-2 mb-2.5">
            {t('recurring.noActivitiesDesc')}
          </Text>
          <TouchableOpacity
            onPress={handleOpenAddModal}
            className="px-3 py-1.5 bg-theme-accent-strong rounded-lg flex-row items-center gap-x-1"
          >
            <Ionicons name="add-circle-outline" size={14} color="#FFFFFF" />
            <Text className="text-white text-xs font-bold">{t('recurring.addActivity')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View className="gap-y-2">
          {trainings.map((item) => {
            const badgeClasses = getIntensityBadgeColor(item.intensity);
            return (
              <View
                key={item.id}
                className="p-3 bg-theme-bg rounded-xl border border-theme-border/60 flex-row items-center justify-between"
              >
                <View className="flex-row items-center gap-x-3 flex-1 mr-2">
                  <View className="w-10 h-10 rounded-xl bg-theme-accent/15 items-center justify-center">
                    <Text className="text-xs font-bold text-theme-accent uppercase font-rajdhani">
                      {t(`days.${String(item.day_of_week || '').toLowerCase()}Short`, item.day_of_week)}
                    </Text>
                  </View>

                  <View className="flex-1">
                    <Text className="text-xs font-bold text-theme-text" numberOfLines={1}>
                      {item.title}
                    </Text>
                    <View className="flex-row items-center gap-x-2 mt-1 flex-wrap">
                      <Text className="text-[11px] text-theme-muted">
                        {item.duration_minutes} min{item.start_time ? ` • ${item.start_time}` : ''}
                      </Text>
                      <View className={`px-1.5 py-0.5 rounded ${badgeClasses}`}>
                        <Text className="text-[10px] font-bold uppercase">
                          {t(`workoutDetail.${item.intensity || 'moderate'}`, item.intensity)}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                <TouchableOpacity
                  onPress={() => handleDelete(item)}
                  activeOpacity={0.7}
                  className="p-1.5 rounded-lg bg-theme-card border border-theme-border/40"
                >
                  <Ionicons name="trash-outline" size={15} color="#EF4444" />
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      )}

      <RecurringTrainingSheet visible={modalVisible} onClose={() => setModalVisible(false)} onSaved={fetchTrainings} />
    </Card>
  );
};
