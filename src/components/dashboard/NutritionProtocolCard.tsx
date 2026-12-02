import React from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { NutritionMacro } from '../../types/dashboard';
import { NutritionProtocol } from '../../types/physique';
import { usePhysique } from '../../context/PhysiqueStore';

interface NutritionProtocolCardProps {
  nutrition: NutritionMacro | NutritionProtocol | any;
}

const MACROS = [
  { key: 'carbs', label: 'dashboard.carbs', color: '#F59E0B' },
  { key: 'protein', label: 'dashboard.protein', color: '#8B5CF6' },
  { key: 'fat', label: 'dashboard.fat', color: '#F43F5E' },
] as const;

/**
 * Today's fuelling at a glance: the calories left as one number, the kind of
 * day as a tag, and each macro as a bar in grams. This replaced a header, a
 * rationale paragraph and three rings that each said the same target twice
 * ("of 180g", "180g left").
 */
export function NutritionProtocolCard({ nutrition }: NutritionProtocolCardProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const { clearLoggedNutrition } = usePhysique();

  const handleClearLoggedFood = async () => {
    try {
      await clearLoggedNutrition();
    } catch (err) {
      console.error('Failed to clear logged nutrition:', err);
    }
  };

  const rawItems = nutrition.loggedItems;
  const loggedItems: any[] = React.useMemo(() => {
    return Array.isArray(rawItems)
      ? rawItems
      : typeof rawItems === 'string'
        ? rawItems
            .split(',')
            .map((s) => s.trim().replace(/^(and\s+a\s+|and\s+|also\s+had\s+|besides\s+that\s+)/i, '').trim())
            .filter(Boolean)
        : [];
  }, [rawItems]);

  const targets = {
    carbs: Math.round(nutrition.carbsTarget || nutrition.carbs || 0),
    protein: Math.round(nutrition.proteinTarget || nutrition.protein || 0),
    fat: Math.round(nutrition.fatTarget || nutrition.fat || 0),
  };
  const logged = {
    carbs: Math.round(nutrition.loggedCarbs || 0),
    protein: Math.round(nutrition.loggedProtein || 0),
    fat: Math.round(nutrition.loggedFat || 0),
  };
  const hasLoggedFood = logged.carbs > 0 || logged.protein > 0 || logged.fat > 0;
  // Same sum as the Fueling card on Progress → Body, so the two agree.
  const targetKcal = Math.round(targets.carbs * 4 + targets.protein * 4 + targets.fat * 9);
  const loggedKcal = Math.round(logged.carbs * 4 + logged.protein * 4 + logged.fat * 9);
  const kcalLeft = Math.max(0, targetKcal - loggedKcal);

  return (
    <View className="mb-5 gap-y-4">
      {/* One number: what's left today */}
      <View className="flex-row items-end justify-between gap-3">
        {targetKcal > 0 ? (
          kcalLeft > 0 ? (
            <Text className="flex-shrink">
              <Text className="text-[44px] leading-[46px] font-bold font-rajdhani text-theme-text">
                {kcalLeft.toLocaleString()}
              </Text>
              <Text className="text-[15px] font-semibold text-theme-muted"> {t('fuelingCard.kcalLeft')}</Text>
            </Text>
          ) : (
            <View className="flex-row items-center gap-1.5">
              <Ionicons name="checkmark-circle" size={20} color="#10B981" />
              <Text className="text-xl font-extrabold text-theme-text">{t('dashboard.targetMet', 'Target met')}</Text>
            </View>
          )
        ) : (
          <View />
        )}
        {hasLoggedFood && (
          <TouchableOpacity
            onPress={handleClearLoggedFood}
            className="flex-row items-center gap-1 px-3 py-1.5 rounded-full border border-theme-border mb-1.5"
          >
            <Ionicons name="refresh-outline" size={12} color={theme.textSecondary} />
            <Text className="text-xs font-bold text-theme-muted">{t('dashboard.resetToday')}</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* The kind of day as a tag, and its macro emphasis in a few words */}
      {nutrition.focusTitle || nutrition.rationale ? (
        <View className="-mt-2 gap-y-1.5 items-start">
          {nutrition.focusTitle ? (
            <View className="px-2.5 py-1 rounded-full bg-theme-text/10 max-w-full">
              <Text className="text-xs font-bold text-theme-text" numberOfLines={1}>
                {nutrition.focusTitle}
              </Text>
            </View>
          ) : null}
          {nutrition.rationale ? (
            <Text className="text-[13px] leading-[18px] text-theme-muted" numberOfLines={2}>
              {nutrition.rationale}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Each macro as a bar: eaten / target in grams */}
      <View className="px-4 py-1 bg-theme-card border border-theme-border rounded-tile">
        {MACROS.map((m, i) => {
          const target = targets[m.key];
          const eaten = logged[m.key];
          const pct = target > 0 ? Math.min(100, (eaten / target) * 100) : 0;
          return (
            <View key={m.key} className={`py-3 ${i > 0 ? 'border-t border-theme-border/60' : ''}`}>
              <View className="flex-row items-baseline justify-between">
                <View className="flex-row items-center gap-2">
                  <View className="w-2 h-2 rounded-full" style={{ backgroundColor: m.color }} />
                  <Text className="text-sm text-theme-muted">{t(m.label)}</Text>
                </View>
                <Text className="text-base font-bold font-rajdhani text-theme-text">
                  {eaten}
                  <Text className="text-theme-muted"> / {target} g</Text>
                </Text>
              </View>
              <View className="h-1.5 rounded-full mt-2 overflow-hidden" style={{ backgroundColor: `${m.color}33` }}>
                <View className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: m.color }} />
              </View>
            </View>
          );
        })}
      </View>

      {/* What was logged today */}
      {loggedItems.length > 0 && (
        <View className="gap-y-1.5">
          <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted px-1">
            {t('fuelingCard.loggedFoods')}
          </Text>
          {loggedItems.map((item: any, idx: number) => (
            <View
              key={`${item.name || item}-${idx}`}
              className="flex-row items-center justify-between px-3.5 py-2.5 bg-theme-card rounded-tile border border-theme-border"
            >
              <Text className="text-sm font-semibold text-theme-text flex-1">{typeof item === 'string' ? item : item.name}</Text>
              {typeof item !== 'string' && item.calories && (
                <Text className="text-sm font-bold font-rajdhani text-theme-muted">{item.calories} kcal</Text>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
