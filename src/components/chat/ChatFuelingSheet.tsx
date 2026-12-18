import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/use-theme';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { TodayActionButton, TodayCloseButton } from '../home/today/TodayControls';
import { useLanguage } from '../../context/LanguageContext';
import { getLocaleTag } from '../../locales/i18n';

/** The colours of the macro rings, so a macro looks the same everywhere. */
const MACROS = [
  { key: 'carbs', label: 'dashboard.carbs', fallback: 'Carbs', color: '#F59E0B' },
  { key: 'protein', label: 'dashboard.protein', fallback: 'Protein', color: '#8B5CF6' },
  { key: 'fat', label: 'dashboard.fat', fallback: 'Fat', color: '#F43F5E' },
] as const;

type MacroKey = (typeof MACROS)[number]['key'];

export interface FuelingNumbers {
  target: Record<MacroKey, number>;
  logged: Record<MacroKey, number>;
}

interface ChatFuelingSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The sheet has closed: see BottomSheetModal's onHidden. */
  onHidden?: () => void;
  fueling: FuelingNumbers;
  coachName: string;
  onLogMeal: () => void;
  onAskWhatToEat: () => void;
  /** Clears what was logged today; offered only once something is. */
  onReset: () => void;
}

function Bar({ ratio, color }: { ratio: number; color: string }) {
  return (
    <View className="h-2.5 rounded-full bg-theme-inset overflow-hidden">
      <View style={{ width: `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`, backgroundColor: color }} className="h-full rounded-full" />
    </View>
  );
}

/**
 * Today's fueling from the coach chat (the designer's mockup): the day's energy target, what
 * is left of it, what is left of each macro, then log a meal (a photo the coach reads) or ask
 * the coach what to eat. Energy is worked out from the macros (4 / 4 / 9 kcal per gram).
 */
export function ChatFuelingSheet({ visible, onClose, onHidden, fueling, coachName, onLogMeal, onAskWhatToEat, onReset }: ChatFuelingSheetProps) {
  const theme = useTheme();
  const { t, language } = useLanguage();
  const fmt = (n: number) => Math.round(n).toLocaleString(getLocaleTag(language));

  const kcal = (m: Record<MacroKey, number>) => m.carbs * 4 + m.protein * 4 + m.fat * 9;
  const targetKcal = kcal(fueling.target);
  const loggedKcal = kcal(fueling.logged);
  const kcalLeft = targetKcal - loggedKcal;
  const anythingLogged = loggedKcal > 0;

  const header = (
    <View className="flex-row items-center justify-between mb-2">
      <Text className="text-2xl font-extrabold text-theme-text">{t('coach.todaysFueling', "Today's fueling")}</Text>
      <View className="flex-row items-center gap-2">
        {anythingLogged ? (
          <TouchableOpacity
            onPress={onReset}
            accessibilityRole="button"
            className="flex-row items-center gap-1 bg-theme-inset px-2.5 py-1.5 rounded-full"
          >
            <Ionicons name="refresh-outline" size={12} color={theme.textSecondary} />
            <Text className="text-xs font-bold text-theme-muted">{t('common.reset', 'Reset')}</Text>
          </TouchableOpacity>
        ) : null}
        <TodayCloseButton onPress={onClose} label={t('common.close', 'Close')} />
      </View>
    </View>
  );

  return (
    <BottomSheetModal visible={visible} onClose={onClose} onHidden={onHidden} showHandle header={header}>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false} bounces={false}>
        <View className="items-center pt-3">
          <Text style={{ fontVariant: ['tabular-nums'] }} className="text-5xl font-extrabold text-theme-text">
            {fmt(targetKcal)}
          </Text>
          <Text className="text-sm font-medium text-theme-muted">{t('coach.kcalTarget', 'kcal target')}</Text>
        </View>

        <View className="mt-4">
          <Bar ratio={targetKcal ? loggedKcal / targetKcal : 0} color={theme.tint} />
        </View>
        <View className="flex-row items-baseline justify-center gap-1.5 mt-2.5">
          <Text style={{ fontVariant: ['tabular-nums'] }} className="text-2xl font-extrabold text-theme-text">
            {fmt(Math.abs(kcalLeft))}
          </Text>
          <Text className="text-base font-semibold text-theme-muted">
            {kcalLeft >= 0 ? t('coach.kcalLeft', 'kcal left') : t('coach.kcalOver', 'kcal over')}
          </Text>
        </View>

        <View className="gap-y-2.5 mt-5">
          {MACROS.map((m) => {
            const left = fueling.target[m.key] - fueling.logged[m.key];
            return (
              <View key={m.key} className="rounded-card bg-theme-card border border-theme-border px-4 py-3.5">
                <View className="flex-row items-center justify-between mb-3">
                  <View className="flex-row items-center gap-2.5">
                    <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: m.color }} />
                    <Text className="text-base font-bold text-theme-text">{t(m.label, m.fallback)}</Text>
                  </View>
                  <View className="flex-row items-baseline gap-1">
                    <Text style={{ fontVariant: ['tabular-nums'] }} className="text-xl font-extrabold text-theme-text">
                      {fmt(Math.abs(left))}
                    </Text>
                    <Text className="text-sm font-semibold text-theme-muted">
                      {left >= 0 ? t('coach.gramsLeft', 'g left') : t('coach.gramsOver', 'g over')}
                    </Text>
                  </View>
                </View>
                <Bar ratio={fueling.target[m.key] ? fueling.logged[m.key] / fueling.target[m.key] : 0} color={m.color} />
              </View>
            );
          })}
        </View>

        <TodayActionButton className="mt-6" label={t('coach.logMeal', 'Log a meal')} icon="images-outline" onPress={onLogMeal} />
        <TouchableOpacity onPress={onAskWhatToEat} accessibilityRole="button" className="items-center py-3.5">
          <Text className="text-sm font-bold" style={{ color: theme.tint }}>
            {t('coach.askWhatToEat', 'Ask {name} what to eat', { name: coachName })}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </BottomSheetModal>
  );
}
