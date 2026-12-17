import React from 'react';
import { Platform, Text, View } from 'react-native';
import { ScalePressable } from '../ui/ScalePressable';
import { getAppVersionInfo } from '../../utils/appVersion';

/**
 * Option ids for the in-app survey. They must match server/services/survey.js, which
 * validates every answer against its own copy; labels come from locales (survey.options).
 */
export const HEARD_FROM = [
  'friend', 'club', 'strava', 'instagram', 'facebook', 'linkedin', 'tiktok',
  'reddit', 'store_search', 'google', 'article', 'ai_assistant', 'other',
] as const;
export const TRIED_FOR = ['ai_coach', 'race_plan', 'adapts', 'watch_sync', 'multisport', 'other'] as const;
export const USED_BEFORE = ['runna', 'trainingpeaks', 'garmin_coach', 'human_coach', 'internet_plan', 'nothing', 'other'] as const;
export const DISAPPOINTED = ['very', 'somewhat', 'not'] as const;

/** Platform, version and language travel with every answer, for the admin page. */
export const surveyMeta = (language: string) => ({
  platform: Platform.OS,
  appVersion: getAppVersionInfo().version,
  language,
});

interface OptionChipProps {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
  /** Bigger type and padding, for the Today screen's survey card. */
  large?: boolean;
}

/** A tappable answer. Selected answers wear the accent, like the sport chips elsewhere. */
export function OptionChip({ label, selected, disabled, onPress, large = false }: OptionChipProps) {
  return (
    <ScalePressable
      onPress={onPress}
      disabled={disabled}
      activeScale={0.94}
      haptic="selection"
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      className={`${large ? 'px-3.5 py-2.5' : 'px-3 py-2'} rounded-xl border ${
        selected ? 'bg-theme-accent-soft border-theme-accent-border' : 'bg-theme-bg border-theme-border'
      }`}
    >
      <Text
        className={`${large ? 'text-sm' : 'text-xs'} ${selected ? 'font-bold text-theme-accent-text' : 'font-semibold text-theme-text'}`}
      >
        {label}
      </Text>
    </ScalePressable>
  );
}

export function OptionWrap({ children }: { children: React.ReactNode }) {
  return <View className="flex-row flex-wrap gap-2">{children}</View>;
}
