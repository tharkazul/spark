import React, { useMemo } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  Extrapolation,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/hooks/use-theme';

const TRIGGER_THRESHOLD = 46;
const MAX_PULL = 68;

interface SwipeableMessageRowProps {
  isUser: boolean;
  enabled: boolean;
  onReply: () => void;
  children: React.ReactNode;
}

const triggerHaptic = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
};

/**
 * Pull-inwards swipe-to-reply wrapper for chat bubbles:
 * - Coach messages (left-aligned): swipe right (inwards) to reply.
 * - User messages (right-aligned): swipe left (inwards) to reply.
 *
 * Uses directional activeOffsetX + failOffsetY so vertical FlatList scrolling
 * and outward tab-pager swipes stay responsive.
 */
export const SwipeableMessageRow: React.FC<SwipeableMessageRowProps> = ({
  isUser,
  enabled,
  onReply,
  children,
}) => {
  const theme = useTheme();
  const translateX = useSharedValue(0);
  const triggered = useSharedValue(false);

  const panGesture = useMemo(() => {
    return Gesture.Pan()
      .enabled(enabled)
      .failOffsetY([-10, 10])
      // Pull inwards only: coach (left) -> right (+5), user (right) -> left (-5).
      // Small offset lets the bubble claim inward pulls before the tab pager's scroll view steals them.
      .activeOffsetX(isUser ? -5 : 5)
      .failOffsetX(isUser ? 6 : -6)
      .onUpdate((e) => {
        'worklet';
        const raw = isUser ? Math.min(0, e.translationX) : Math.max(0, e.translationX);
        const abs = Math.abs(raw);
        // Smooth rubber-band damping past the trigger threshold.
        const damped =
          abs <= TRIGGER_THRESHOLD
            ? abs
            : TRIGGER_THRESHOLD + (abs - TRIGGER_THRESHOLD) * 0.35;
        const clamped = Math.min(MAX_PULL, damped);
        translateX.value = isUser ? -clamped : clamped;

        if (abs >= TRIGGER_THRESHOLD && !triggered.value) {
          triggered.value = true;
          runOnJS(triggerHaptic)();
        } else if (abs < TRIGGER_THRESHOLD * 0.75 && triggered.value) {
          triggered.value = false;
        }
      })
      .onEnd(() => {
        'worklet';
        if (triggered.value) {
          runOnJS(onReply)();
        }
      })
      .onFinalize(() => {
        'worklet';
        triggered.value = false;
        translateX.value = withSpring(0, {
          damping: 22,
          stiffness: 320,
          mass: 0.7,
        });
      });
  }, [enabled, isUser, onReply, translateX, triggered]);

  const bubbleAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const iconAnimatedStyle = useAnimatedStyle(() => {
    const dist = Math.abs(translateX.value);
    const opacity = interpolate(dist, [8, TRIGGER_THRESHOLD], [0, 1], Extrapolation.CLAMP);
    const scale = interpolate(
      dist,
      [8, TRIGGER_THRESHOLD, MAX_PULL],
      [0.6, 1.0, 1.12],
      Extrapolation.CLAMP
    );
    return {
      opacity,
      transform: [{ scale }],
    };
  });

  if (!enabled) {
    return <View className="w-full">{children}</View>;
  }

  return (
    <View className="w-full relative justify-center">
      {/* Reply icon revealed behind the bubble on its outer edge */}
      <Reanimated.View
        pointerEvents="none"
        style={[
          iconAnimatedStyle,
          {
            position: 'absolute',
            ...(isUser ? { right: 6 } : { left: 6 }),
            width: 30,
            height: 30,
            borderRadius: 15,
            backgroundColor: theme.card,
            borderWidth: 1,
            borderColor: theme.border,
            alignItems: 'center',
            justifyContent: 'center',
          },
        ]}
      >
        <Ionicons
          name="arrow-undo"
          size={15}
          color={theme.tint}
        />
      </Reanimated.View>

      <GestureDetector gesture={panGesture}>
        <Reanimated.View style={bubbleAnimatedStyle} className="w-full">
          {children}
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
};
