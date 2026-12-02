import React, { useEffect } from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { View, Text } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  useReducedMotion,
  Easing,
} from 'react-native-reanimated';
import { useTheme } from '@/hooks/use-theme';
import { RookaMark } from './RookaPoints';
import { getRookaLevelInfo } from '../../utils/gamification';
import { formatNumber } from '../../utils/format';

export interface LevelProgressProps {
  totalRooka?: number;
  level?: number;
  className?: string;
  showCard?: boolean;
}

/**
 * The rooka level: the level once, a bar, and the XP to the next one.
 *
 * It used to say the level three times (a "ROOKA LEVEL" label, "Level 11" and
 * a large "11") and the XP twice ("444 / 1,168 XP" and "724 XP to Level 12").
 */
export function LevelProgress({
  totalRooka = 0,
  level: overrideLevel,
  className = '',
}: LevelProgressProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const reducedMotion = useReducedMotion();

  const levelInfo = getRookaLevelInfo(totalRooka);
  const displayLevel = totalRooka > 0 ? levelInfo.level : (overrideLevel !== undefined ? overrideLevel : levelInfo.level);
  const targetPercent = Math.min(Math.max(levelInfo.progress * 100, 0), 100);

  const animatedWidth = useSharedValue(reducedMotion ? targetPercent : 0);

  useEffect(() => {
    if (reducedMotion) {
      animatedWidth.value = targetPercent;
    } else {
      animatedWidth.value = withTiming(targetPercent, {
        duration: 800,
        easing: Easing.out(Easing.cubic),
      });
    }
  }, [targetPercent, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    width: `${animatedWidth.value}%`,
  }));

  return (
    <View className={`w-full ${className}`}>
      <View className="flex-row items-center gap-x-3">
        <View className="w-10 h-10 rounded-full bg-theme-accent-soft items-center justify-center border border-theme-accent/20">
          <RookaMark size={20} color={theme.tint} />
        </View>
        <Text className="flex-1 text-xl font-extrabold text-theme-text">
          {t('uiExtra.level', { level: displayLevel })}
        </Text>
        <Text style={{ fontVariant: ['tabular-nums'] }} className="text-[13px] font-semibold text-theme-muted">
          {t('uiExtra.xpToLevel', { xp: formatNumber(levelInfo.xpRemaining), level: displayLevel + 1 })}
        </Text>
      </View>

      <View className="w-full h-2 bg-theme-inset rounded-full overflow-hidden mt-3.5">
        <Animated.View style={[animatedStyle, { backgroundColor: theme.tint }]} className="h-full rounded-full" />
      </View>
    </View>
  );
}
