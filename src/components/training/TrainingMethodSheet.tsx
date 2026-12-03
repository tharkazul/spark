import React, { useEffect } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';

import { BottomSheetModal } from '../ui/BottomSheetModal';
import { Button } from '../ui/Button';
import { useLanguage } from '../../context/LanguageContext';
import { useSeason } from '../../context/SeasonStore';
import { useCoachChat } from '../../context/CoachChatStore';
import { useTheme } from '@/hooks/use-theme';
import { track } from '../../services/analytics';
import type { TrainingMethodKey } from '../../types/season';
import { EFFECT_KEYS, METHOD_META } from '../../utils/trainingMethods';

interface TrainingMethodSheetProps {
  /** The method to explain, or null when the sheet is closed. */
  method: TrainingMethodKey | null;
  onClose: () => void;
  /** Where it was opened from, for usage stats. */
  from: 'chip' | 'banner';
}

const EVIDENCE_DOTS = { strong: 3, moderate: 2, practice: 1 } as const;

/** One quality in the chart: its name and 0-3 filled segments. */
function EffectRow({ label, level, color }: { label: string; level: number; color: string }) {
  return (
    <View className="flex-row items-center gap-3 py-1">
      <Text className={`w-32 text-[13px] ${level > 0 ? 'text-theme-text' : 'text-theme-muted'}`} numberOfLines={1}>
        {label}
      </Text>
      <View className="flex-1 flex-row gap-1">
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: color, opacity: i < level ? 1 : 0.12 }} />
        ))}
      </View>
    </View>
  );
}

/** Segments for the weeks of a block, filled up to the current week. */
export function BlockProgress({ week, weeks, color }: { week: number; weeks: number; color: string }) {
  return (
    <View className="flex-row gap-1">
      {Array.from({ length: weeks }, (_, i) => (
        <View
          key={i}
          style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: color, opacity: i < week ? 1 : 0.2 }}
        />
      ))}
    </View>
  );
}

/**
 * What a training method is and why it works, opened from a workout's method chip or the
 * week's block banner. For the athlete's current block it also shows the week of the block
 * and this week's key sessions.
 */
export function TrainingMethodSheet({ method, onClose, from }: TrainingMethodSheetProps) {
  const { t, language } = useLanguage();
  const theme = useTheme();
  const { data, refresh } = useSeason();
  const { sendMessage } = useCoachChat();

  useEffect(() => {
    if (!method) return;
    track('training_method_opened', { from, method });
    // The block may have changed in chat since the season was last fetched.
    refresh();
  }, [method, from, refresh]);

  if (!method) return null;

  const meta = METHOD_META[method];
  const info = data?.trainingMethod || null;
  const current = info?.method && info.method.key === method ? info.method : null;
  const name = t(`trainingMethod.name_${method}`);
  const sessions = current ? (info?.sessions || []).filter((s) => s.method === method) : [];
  const weekday = (iso: string) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(language || 'en', { weekday: 'short', day: 'numeric' });
  const chosenLine = current
    ? current.chosenBy === 'athlete'
      ? t('trainingMethod.chosenByYou')
      : info?.phase
        ? t('trainingMethod.chosenByRooka', { phase: t(`goal.phase_${info.phase}`).toLowerCase() })
        : t('trainingMethod.chosenNoRace')
    : null;

  return (
    <BottomSheetModal
      visible
      onClose={onClose}
      showHandle
      header={
        <View className="flex-row items-center gap-3 pb-3 mb-3 border-b border-theme-border/40">
          <View className="w-10 h-10 rounded-full bg-theme-accent/15 items-center justify-center">
            <Ionicons name={meta.icon} size={19} color={theme.tint} />
          </View>
          <View className="flex-1">
            <Text className="text-lg font-extrabold text-theme-text">{name}</Text>
            <Text className="text-[13px] text-theme-muted font-medium" numberOfLines={2}>
              {t(`trainingMethod.trains_${method}`)}
            </Text>
          </View>
        </View>
      }
    >
      <View className="pb-4">
        <ScrollView showsVerticalScrollIndicator={false} className="max-h-[520px]">
          {/* Where the athlete is in the block */}
          {current ? (
            <View className="mb-4">
              <View className="flex-row items-baseline justify-between mb-2">
                <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted">
                  {t('trainingMethod.blockLabel')}
                </Text>
                <Text style={{ fontVariant: ['tabular-nums'] }} className="text-[15px] font-bold text-theme-text">
                  {t('trainingMethod.weekOf', { week: current.weekOfBlock, weeks: current.weeks })}
                </Text>
              </View>
              <BlockProgress week={current.weekOfBlock} weeks={current.weeks} color={theme.tint} />
              {chosenLine ? <Text className="text-[13px] text-theme-muted mt-2">{chosenLine}</Text> : null}
              {info?.isRecovery ? (
                <Text className="text-[13px] text-theme-text mt-1">{t('trainingMethod.recoveryWeek')}</Text>
              ) : null}
            </View>
          ) : null}

          {/* Why it works, in one sentence */}
          <Text className="text-[15px] leading-[21px] text-theme-text">{t(`trainingMethod.explain_${method}`)}</Text>

          {/* Where the effects are found */}
          <View className="mt-4 p-3.5 bg-theme-card border border-theme-border rounded-tile">
            <View className="flex-row items-baseline justify-between mb-2.5">
              <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted">
                {t('trainingMethod.effectsTitle')}
              </Text>
              <Text style={{ fontVariant: ['tabular-nums'] }} className="text-[12px] font-bold text-theme-muted">
                {t('trainingMethod.feels', { min: meta.feels[0], max: meta.feels[1] })}
              </Text>
            </View>
            {EFFECT_KEYS.map((effect, i) => (
              <EffectRow key={effect} label={t(`trainingMethod.effect_${effect}`)} level={meta.effects[i]} color={theme.tint} />
            ))}
          </View>

          {/* This week's key sessions */}
          {current && sessions.length ? (
            <View className="mt-4">
              <Text className="text-[11px] font-bold uppercase tracking-wider text-theme-muted mb-1">
                {t('trainingMethod.thisWeekTitle')}
              </Text>
              {sessions.map((s) => (
                <View key={`${s.date}-${s.description}`} className="flex-row gap-3 py-0.5">
                  <Text style={{ fontVariant: ['tabular-nums'] }} className="w-16 text-[14px] font-bold text-theme-muted">
                    {weekday(s.date)}
                  </Text>
                  <Text className="flex-1 text-[14px] text-theme-text" numberOfLines={1}>
                    {s.description}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {/* Evidence, one line */}
          <View className="flex-row items-center gap-2 mt-4">
            <View className="flex-row gap-0.5">
              {[0, 1, 2].map((i) => (
                <View
                  key={i}
                  style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.tint, opacity: i < EVIDENCE_DOTS[meta.evidence] ? 1 : 0.2 }}
                />
              ))}
            </View>
            <Text className="flex-1 text-[12px] text-theme-muted" numberOfLines={2}>
              {t(`trainingMethod.evidence_${meta.evidence}`)}
              {meta.cite ? ` · ${meta.cite}` : ''}
            </Text>
          </View>
        </ScrollView>

        <View className="pt-3 border-t border-theme-border/40 mt-4 gap-2">
          <Button
            label={t('trainingMethod.askCoach')}
            variant="secondary"
            leftIcon={<Ionicons name="chatbubble-ellipses-outline" size={16} color={theme.tint} />}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              sendMessage(t('trainingMethod.askQuestion', { name }));
              onClose();
              router.push('/coach');
            }}
          />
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
}
