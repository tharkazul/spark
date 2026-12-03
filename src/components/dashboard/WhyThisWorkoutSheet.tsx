import React, { useEffect } from 'react';
import { track } from '../../services/analytics';
import { View, Text, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { Button } from '../ui/Button';
import { WorkoutItem } from '../../types/dashboard';
import { useTheme } from '@/hooks/use-theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { sportColor } from '@/constants/theme';
import { useLanguage } from '../../context/LanguageContext';
import { useHealth } from '../../context/HealthStore';
import { useUser } from '../../context/UserStore';
import { useActivities } from '../../context/ActivityStore';
import { usePhysique } from '../../context/PhysiqueStore';
import { calculatePMCMetrics } from '../../utils/pmcUtils';
import { getBodyPartLabel, ActiveNiggle } from '../progress/AnatomicalBodyMap';
import { calculateWorkoutDurationMinutes } from '../../utils/format';
import { useSeason } from '../../context/SeasonStore';
import { isMethodKey } from '../../utils/trainingMethods';

interface WhyThisWorkoutSheetProps {
  visible: boolean;
  onClose: () => void;
  workout: WorkoutItem | null;
  dayName: string;
}

type T = (key: string, params?: any) => string;

/**
 * What the session is for, in a word or two. Workout titles are written in the
 * athlete's language, so the keywords cover all app languages.
 */
function aimOf(title: string, sport: string, t: T): string {
  const s = title.toLowerCase();
  if (/zone 2|zone2|base|basis|endurance|easy|duur|rustig|grundlage|locker|fondo|suave|fácil|facile|fondamentale/.test(s)) {
    return t('whyWorkout.aimAerobic');
  }
  if (/race|pace|wedstrijd|wettkampf|carrera|compétition/.test(s)) return t('whyWorkout.aimRace');
  if (/tempo|threshold|sweet spot|drempel|schwelle|umbral|seuil/.test(s)) return t('whyWorkout.aimThreshold');
  if (/vo2|interval|speed|hiit|snelheid|sprint|intervall|intervalo|intervalle|vitesse|velocidad/.test(s)) {
    return t('whyWorkout.aimSpeed');
  }
  if (sport === 'STRENGTH') return t('whyWorkout.aimStrength');
  return t('whyWorkout.aimFitness');
}

/** One fact: icon, label on the left, the answer on the right. */
function FactRow({
  icon,
  iconColor,
  label,
  value,
  detail,
  first,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  label: string;
  value: string;
  detail?: string;
  first?: boolean;
}) {
  return (
    <View className={`flex-row items-center gap-3 min-h-[52px] py-2 ${first ? '' : 'border-t border-theme-border/60'}`}>
      <Ionicons name={icon} size={20} color={iconColor} />
      <Text className="flex-1 text-[15px] text-theme-muted">{label}</Text>
      <Text className="text-[15px] font-bold text-theme-text text-right flex-shrink" numberOfLines={2}>
        {value}
        {detail ? <Text className="font-semibold text-theme-muted"> {detail}</Text> : null}
      </Text>
    </View>
  );
}

/**
 * Why this workout, as four facts and the coach's note. Each fact used to be
 * a card with a sentence of explanation, but those sentences were fixed text,
 * the same for every workout; only the answer in each changed. So now it
 * shows just the answers.
 */
export const WhyThisWorkoutSheet: React.FC<WhyThisWorkoutSheetProps> = ({
  visible,
  onClose,
  workout,
  dayName,
}) => {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { t } = useLanguage();
  const { user } = useUser();
  const { activities } = useActivities();
  const { physiqueLogs } = usePhysique();
  const { niggles } = useHealth();
  const { data: seasonData } = useSeason();

  useEffect(() => {
    if (visible && workout) track('why_this_workout_opened');
  }, [visible, workout]);

  if (!workout) return null;

  const activeNiggles = (niggles || []) as ActiveNiggle[];
  const pmc = calculatePMCMetrics(
    activities,
    user?.athlete_metrics?.weight_kg || 0,
    physiqueLogs
  );
  const tsb = Math.round(pmc.tsb);
  const formWord =
    pmc.tsb < -25 ? t('whyWorkout.formTired') : pmc.tsb < -10 ? t('whyWorkout.formReady') : t('whyWorkout.formBalanced');

  const durationMin = calculateWorkoutDurationMinutes(workout);

  // Check user availability for this day of week
  const rawAvailability = (user as any)?.trainingAvailability || (user as any)?.training_availability;
  let dayMaxMins = 60;
  if (rawAvailability) {
    const dayKey = dayName.slice(0, 3);
    const availObj = typeof rawAvailability === 'string' ? JSON.parse(rawAvailability) : rawAvailability;
    const match = availObj?.[dayKey] || availObj?.[dayKey.toLowerCase()] || availObj?.[dayKey.toUpperCase()];
    if (match && typeof match.maxMinutes === 'number') {
      dayMaxMins = match.maxMinutes;
    }
  }

  const sport = String(workout.type || '').toUpperCase();
  // A key session of a training method block: the method is the aim, and its block week.
  const method = isMethodKey(workout.method) ? workout.method : null;
  const block = seasonData?.trainingMethod?.method;
  const methodWeek = method && block && block.key === method ? t('trainingMethod.weekOf', { week: block.weekOfBlock, weeks: block.weeks }) : null;
  const niggleNames = activeNiggles.map((n) => getBodyPartLabel(n.body_part)).join(', ');

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      showHandle={true}
      header={
        <View className="flex-row items-center pb-3 mb-3 border-b border-theme-border/40">
          <View className="flex-row items-center gap-3 flex-1">
            <View className="w-10 h-10 rounded-full bg-theme-accent/15 items-center justify-center">
              <Ionicons name="sparkles" size={18} color={theme.tint} />
            </View>
            <View className="flex-1">
              <Text className="text-lg font-extrabold text-theme-text">{t('whyWorkout.title')}</Text>
              <Text className="text-[13px] text-theme-muted font-medium" numberOfLines={1}>
                {workout.title}
              </Text>
            </View>
          </View>
        </View>
      }
    >
      <View className="pb-4">
        <ScrollView showsVerticalScrollIndicator={false} className="max-h-[500px]">
          <View className="px-4 bg-theme-card border border-theme-border rounded-tile">
            <FactRow
              first
              icon={activeNiggles.length > 0 ? 'shield-checkmark' : 'checkmark-circle'}
              iconColor={activeNiggles.length > 0 ? '#F59E0B' : '#10B981'}
              label={t('whyWorkout.niggles')}
              value={activeNiggles.length > 0 ? niggleNames : t('whyWorkout.none')}
            />
            <FactRow
              icon="pulse"
              iconColor="#8B5CF6"
              label={t('whyWorkout.form')}
              value={formWord}
              detail={`${tsb > 0 ? '+' : tsb < 0 ? '−' : ''}${Math.abs(tsb)}`}
            />
            <FactRow
              icon="time-outline"
              iconColor={theme.tint}
              label={t('whyWorkout.time')}
              value={String(durationMin)}
              detail={t('whyWorkout.ofMinutes', { mins: dayMaxMins })}
            />
            <FactRow
              icon="locate-outline"
              iconColor={sportColor(sport, scheme)}
              label={t('whyWorkout.aim')}
              value={method ? t(`trainingMethod.name_${method}`) : aimOf(workout.title || '', sport, t)}
            />
          </View>

          {method ? (
            <View className="mt-4 p-3.5 bg-theme-accent/10 rounded-tile">
              <View className="flex-row items-baseline justify-between gap-2">
                <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted">
                  {t('trainingMethod.partOfBlock')}
                </Text>
                {methodWeek ? (
                  <Text style={{ fontVariant: ['tabular-nums'] }} className="text-[13px] font-bold text-theme-text">
                    {methodWeek}
                  </Text>
                ) : null}
              </View>
              <Text className="text-[15px] font-bold text-theme-text mt-1">{t(`trainingMethod.name_${method}`)}</Text>
              <Text className="text-[15px] leading-[21px] text-theme-text mt-1">{t(`trainingMethod.explain_${method}`)}</Text>
            </View>
          ) : null}

          {workout.coachNote ? (
            <View className="flex-row gap-3 pt-4 px-1">
              <Ionicons name="chatbubble-ellipses-outline" size={20} color={theme.tint} style={{ marginTop: 1 }} />
              <View className="flex-1">
                <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted">
                  {t('whyWorkout.coach')}
                </Text>
                <Text className="text-[15px] leading-[21px] text-theme-text mt-1">{workout.coachNote}</Text>
              </View>
            </View>
          ) : null}
        </ScrollView>

        {/* Done / Dismiss Button */}
        <View className="pt-3 border-t border-theme-border/40 mt-4">
          <Button
            label={t('common.gotIt')}
            variant="primary"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onClose();
            }}
          />
        </View>
      </View>
    </BottomSheetModal>
  );
};

export default WhyThisWorkoutSheet;
