import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { Activity } from '../../types/activity';
import { Chip } from '../ui/Chip';
import { SportArtThumb } from '../ui/SportArtThumb';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { formatActualSummary } from '../../utils/dayActuals';

interface MatchedActualStripProps {
  activity: Activity;
  compact?: boolean;
  onPress?: (activity: Activity) => void;
}

/**
 * Compact actuals readout shown directly inside a planned workout card once a
 * synced/logged activity matches that session, letting the athlete compare
 * planned vs. actual at a glance (e.g. a cut-short interval session).
 */
export function MatchedActualStrip({ activity, compact = false, onPress }: MatchedActualStripProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const summary = formatActualSummary(activity);

  const content = (
    <View
      className={`rounded-xl bg-semantic-success-bg/60 border border-[#10B981]/25 ${
        compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
      }`}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5 flex-1">
          <Ionicons name="checkmark-circle" size={13} color="#10B981" />
          <Text className="text-[10px] font-extrabold uppercase tracking-wider text-semantic-success-text">
            {t('dashboard.actualLabel', 'ACTUAL')}
          </Text>
          {activity.name ? (
            <Text
              numberOfLines={1}
              className="text-xs font-semibold text-theme-text flex-1"
            >
              · {activity.name}
            </Text>
          ) : null}
        </View>

        <View className="flex-row items-center gap-1.5">
          {summary.rookaScore > 0 ? (
            <Chip variant="points" size="sm" label={summary.rookaScore} />
          ) : null}
          {onPress ? (
            <Ionicons name="chevron-forward" size={13} color={theme.textSecondary} />
          ) : null}
        </View>
      </View>

      {summary.items.length > 0 ? (
        <Text
          numberOfLines={1}
          style={{ fontVariant: ['tabular-nums'] }}
          className="text-xs font-bold font-rajdhani text-theme-text mt-1"
        >
          {summary.items.join(' · ')}
        </Text>
      ) : null}
    </View>
  );

  if (!onPress) return content;

  return (
    <TouchableOpacity
      activeOpacity={0.75}
      accessibilityRole="button"
      onPress={() => {
        Haptics.selectionAsync();
        onPress(activity);
      }}
    >
      {content}
    </TouchableOpacity>
  );
}

interface UnplannedActivityCardProps {
  activity: Activity;
  compact?: boolean;
  onPress?: (activity: Activity) => void;
}

/**
 * Compact card for an activity that was logged on a day without matching a
 * planned workout (e.g. an unplanned jog on a rest day, or an extra session).
 */
export function UnplannedActivityCard({ activity, compact = false, onPress }: UnplannedActivityCardProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const summary = formatActualSummary(activity);
  const sport = String(activity.sport_type || activity.type || 'RUN');

  const content = (
    <View
      className={`flex-row items-center gap-2.5 rounded-xl bg-theme-inset border border-theme-border/60 ${
        compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
      }`}
    >
      <SportArtThumb sport={sport} title={activity.name} size={compact ? 38 : 44} radius={10} />
      <View className="flex-1 min-w-0">
        <View className="flex-row items-center gap-1.5">
          <Text
            numberOfLines={1}
            className="text-xs font-bold text-theme-text flex-shrink"
          >
            {activity.name || sport}
          </Text>
          <View className="px-1.5 py-0.5 rounded-full bg-semantic-warning/15">
            <Text className="text-[9px] font-extrabold uppercase tracking-wider text-semantic-warning">
              {t('dashboard.unplannedBadge', 'UNPLANNED')}
            </Text>
          </View>
        </View>
        {summary.items.length > 0 ? (
          <Text
            numberOfLines={1}
            style={{ fontVariant: ['tabular-nums'] }}
            className="text-xs font-bold font-rajdhani text-theme-muted mt-0.5"
          >
            {summary.items.join(' · ')}
          </Text>
        ) : null}
      </View>

      <View className="flex-row items-center gap-1.5">
        {summary.rookaScore > 0 ? (
          <Chip variant="points" size="sm" label={summary.rookaScore} />
        ) : null}
        {onPress ? (
          <Ionicons name="chevron-forward" size={14} color={theme.textSecondary} />
        ) : null}
      </View>
    </View>
  );

  if (!onPress) return content;

  return (
    <TouchableOpacity
      activeOpacity={0.75}
      accessibilityRole="button"
      onPress={() => {
        Haptics.selectionAsync();
        onPress(activity);
      }}
    >
      {content}
    </TouchableOpacity>
  );
}
