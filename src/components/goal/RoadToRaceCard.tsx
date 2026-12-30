import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

import { Card } from '../ui/Card';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { useLanguage } from '../../context/LanguageContext';
import { Season, SeasonWeek } from '../../types/season';
import { SeasonBars } from './SeasonBars';
import { PHASE_COLORS, formatLongSession, formatVolume, phaseLabel } from './seasonFormat';

/**
 * Week by week to race day: one bar per week, coloured by phase, recovery weeks
 * lighter, done weeks filled with what was actually trained. Tap a week for its
 * targets.
 */
export function RoadToRaceCard({ season }: { season: Season }) {
  const { t } = useLanguage();
  const [selected, setSelected] = useState<SeasonWeek | null>(null);
  const current = season.currentWeek;

  return (
    <Card>
      <View className="mb-1">
        <Text className="text-xs font-bold uppercase tracking-wider text-theme-muted">{t('goal.roadTitle')}</Text>
      </View>
      {current && (
        <Text className="text-sm text-theme-text mb-3">
          <Text className="font-bold">{t('goal.thisWeek')} </Text>
          {[formatVolume(current.volume, current.unit), ...current.longSessions.filter((l) => l.value > 0).map((l) => formatLongSession(t, l))].join(' · ')}
        </Text>
      )}

      <SeasonBars season={season} onSelectWeek={setSelected} />

      <BottomSheetModal visible={Boolean(selected)} onClose={() => setSelected(null)} showHandle>
        {selected && <WeekDetail week={selected} />}
      </BottomSheetModal>
    </Card>
  );
}

function WeekDetail({ week }: { week: SeasonWeek }) {
  const { t } = useLanguage();
  const color = PHASE_COLORS[week.phase];
  const explain = week.phase === 'race' ? 'goal.explain_race' : week.isRecovery ? 'goal.explain_recovery' : `goal.explain_${week.phase}`;
  return (
    <View className="pb-8 gap-y-3">
      <View className="flex-row items-center gap-2">
        <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
        <Text className="text-lg font-extrabold text-theme-text">
          {t('goal.weekOf', { n: week.index, total: week.total })} · {phaseLabel(t, week.phase)}
        </Text>
      </View>
      {week.isRecovery && (
        <View className="self-start px-2 py-0.5 rounded-full bg-theme-accent/15">
          <Text className="text-[11px] font-bold text-theme-accent">{t('goal.recoveryWeek')}</Text>
        </View>
      )}
      <Text className="text-sm text-theme-muted leading-relaxed">{t(explain)}</Text>

      <View className="bg-theme-inset rounded-inset p-3 gap-y-1.5">
        <Text className="text-sm text-theme-text">
          <Text className="font-bold">{t('goal.target')}: </Text>
          {formatVolume(week.volume, week.unit)}
        </Text>
        {week.longSessions
          .filter((l) => l.value > 0)
          .map((l, i) => (
            <Text key={i} className="text-sm text-theme-text">
              • {formatLongSession(t, l)}
            </Text>
          ))}
        {week.actualVolume !== null && (week.isPast || week.isCurrent) && (
          <Text className="text-sm text-theme-text">
            <Text className="font-bold">{week.isCurrent ? t('goal.soFar') : t('goal.done')}: </Text>
            {formatVolume(week.actualVolume, week.unit)}
          </Text>
        )}
      </View>
      {week.isCheckpoint && (
        <View className="flex-row items-start gap-2">
          <Ionicons name="stopwatch-outline" size={16} color={color} />
          <Text className="flex-1 text-sm text-theme-muted leading-relaxed">{t('goal.checkpointExplain')}</Text>
        </View>
      )}
    </View>
  );
}
