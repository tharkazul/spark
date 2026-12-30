import * as Haptics from 'expo-haptics';
import React, { useRef, useState } from 'react';
import { NativeScrollEvent, NativeSyntheticEvent, Pressable, ScrollView, Text, View } from 'react-native';

import { accentAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { birthYears } from '../../utils/age';

const ITEM_WIDTH = 64;
const HEIGHT = 48;
const START_YEAR = 1990;

/**
 * Sideways roller for the birth year. Starts in the middle without choosing anything: a year only
 * counts once the athlete swipes or taps. Like DurationRoller, the scroll position is left to the
 * finger after the first layout.
 */
export function BirthYearRoller({
  value,
  onChange,
  disabled = false,
  label,
}: {
  value: number | null;
  onChange: (year: number) => void;
  disabled?: boolean;
  label: string;
}) {
  const theme = useTheme();
  const [years] = useState(() => birthYears());
  const scrollRef = useRef<ScrollView>(null);
  const positioned = useRef(false);
  const touched = useRef(value !== null);
  const reported = useRef(value);
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(() => Math.max(0, years.indexOf(value ?? START_YEAR)));

  const indexAt = (x: number) => Math.max(0, Math.min(years.length - 1, Math.round(x / ITEM_WIDTH)));

  const choose = (i: number) => {
    setIndex(i);
    if (reported.current === years[i]) return;
    reported.current = years[i];
    Haptics.selectionAsync();
    onChange(years[i]);
  };

  const goTo = (i: number) => {
    if (disabled || i < 0 || i >= years.length) return;
    touched.current = true;
    scrollRef.current?.scrollTo({ x: i * ITEM_WIDTH, animated: true });
    choose(i);
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (touched.current) setIndex(indexAt(e.nativeEvent.contentOffset.x));
  };
  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (touched.current) choose(indexAt(e.nativeEvent.contentOffset.x));
  };

  const side = Math.max(0, (width - ITEM_WIDTH) / 2);
  const chosen = value !== null;

  return (
    <View
      style={{ height: HEIGHT }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={chosen ? { text: String(value) } : undefined}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => goTo(index + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: side,
          width: ITEM_WIDTH,
          top: 0,
          bottom: 0,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: chosen ? theme.tint : theme.border,
          backgroundColor: chosen ? accentAlpha(0.12) : undefined,
        }}
      />
      {width > 0 ? (
        <ScrollView
          ref={scrollRef}
          horizontal
          scrollEnabled={!disabled}
          showsHorizontalScrollIndicator={false}
          snapToInterval={ITEM_WIDTH}
          decelerationRate="fast"
          scrollEventThrottle={16}
          contentContainerStyle={{ paddingHorizontal: side }}
          onContentSizeChange={() => {
            if (positioned.current) return;
            positioned.current = true;
            scrollRef.current?.scrollTo({ x: index * ITEM_WIDTH, animated: false });
          }}
          onScrollBeginDrag={() => {
            touched.current = true;
          }}
          onScroll={onScroll}
          onMomentumScrollEnd={settle}
          onScrollEndDrag={(e) => {
            // Let go without a flick: no momentum event follows.
            if (Math.abs(e.nativeEvent.velocity?.x ?? 0) < 0.05) settle(e);
          }}
        >
          {years.map((year, i) => {
            const centre = i === index;
            return (
              <Pressable
                key={year}
                onPress={() => goTo(i)}
                disabled={disabled}
                style={{ width: ITEM_WIDTH, height: HEIGHT }}
                className="items-center justify-center"
              >
                <Text
                  className="font-bold"
                  style={{
                    color: centre && chosen ? theme.tint : theme.textSecondary,
                    fontSize: centre ? 18 : 14,
                    opacity: centre ? 1 : 0.7,
                  }}
                >
                  {year}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}
