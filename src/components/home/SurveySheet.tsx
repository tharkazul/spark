import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';

import { BottomSheetModal } from '../ui/BottomSheetModal';
import { Button } from '../ui/Button';
import { ScalePressable } from '../ui/ScalePressable';
import { TextInput } from '../ui/TextInput';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { surveyApi, SurveyId } from '../../services/apiServices';
import { DISAPPOINTED, OptionChip, OptionWrap, TRIED_FOR, USED_BEFORE, surveyMeta } from './surveyOptions';

interface SurveySheetProps {
  visible: boolean;
  onClose: () => void;
  /** Called with the surveys still due once the answers are saved. */
  onSent: (due: SurveyId[]) => void;
}

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/**
 * The one-week questions (feedback_v1): what made you try rooka, what you used before,
 * how you'd feel without it, the one thing to improve, and whether we may get in touch.
 * Every question is optional; one answer is enough to send. Closing the sheet keeps the
 * invitation on Home; only its × closes the survey for good.
 */
export function SurveySheet({ visible, onClose, onSent }: SurveySheetProps) {
  const { t, language } = useLanguage();
  const theme = useTheme();
  const [triedFor, setTriedFor] = useState<string[]>([]);
  const [triedForOther, setTriedForOther] = useState('');
  const [usedBefore, setUsedBefore] = useState<string[]>([]);
  const [usedBeforeOther, setUsedBeforeOther] = useState('');
  const [disappointed, setDisappointed] = useState<string | null>(null);
  const [improve, setImprove] = useState('');
  const [mayContact, setMayContact] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);

  const hasAnswer = triedFor.length > 0 || usedBefore.length > 0 || disappointed !== null || improve.trim().length > 0;

  const send = async () => {
    setSending(true);
    setError(false);
    const answers: Record<string, unknown> = { may_contact: mayContact };
    if (triedFor.length) answers.tried_for = triedFor;
    if (triedFor.includes('other') && triedForOther.trim()) answers.tried_for_other = triedForOther.trim();
    if (usedBefore.length) answers.used_before = usedBefore;
    if (usedBefore.includes('other') && usedBeforeOther.trim()) answers.used_before_other = usedBeforeOther.trim();
    if (disappointed) answers.disappointed = disappointed;
    if (improve.trim()) answers.improve = improve.trim();
    try {
      const res = await surveyApi.submit('feedback_v1', { answers, ...surveyMeta(language) });
      onSent(Array.isArray(res?.due) ? res.due : []);
    } catch {
      setError(true);
    } finally {
      setSending(false);
    }
  };

  const question = (label: string, hint?: string) => (
    <View className="mb-2">
      <Text className="text-sm font-bold text-theme-text">{label}</Text>
      {hint ? <Text className="text-xs text-theme-muted mt-0.5">{hint}</Text> : null}
    </View>
  );

  const otherInput = (value: string, onChange: (v: string) => void) => (
    <TextInput
      className="mt-2"
      value={value}
      onChangeText={onChange}
      placeholder={t('survey.otherPlaceholderShort')}
      maxLength={120}
    />
  );

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      contentClassName="px-6 pt-3 max-h-[90%]"
      header={
        <View className="flex-row justify-between items-start pb-3 pt-1">
          <View className="flex-1 pr-3">
            <Text className="text-xl font-extrabold text-theme-text">{t('survey.sheetTitle')}</Text>
            <Text className="text-xs text-theme-muted mt-1">{t('survey.sheetSubtitle')}</Text>
          </View>
          <ScalePressable
            onPress={onClose}
            activeScale={0.9}
            haptic="light"
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            className="p-2 -mr-2 bg-theme-bg rounded-full"
          >
            <Ionicons name="close" size={20} color={theme.textSecondary} />
          </ScalePressable>
        </View>
      }
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
        <View className="mb-5">
          {question(t('survey.triedForQ'), t('survey.severalAllowed'))}
          <OptionWrap>
            {TRIED_FOR.map((id) => (
              <OptionChip key={id} label={t(`survey.options.tried_for.${id}`)} selected={triedFor.includes(id)} onPress={() => setTriedFor((l) => toggle(l, id))} />
            ))}
          </OptionWrap>
          {triedFor.includes('other') ? otherInput(triedForOther, setTriedForOther) : null}
        </View>

        <View className="mb-5">
          {question(t('survey.usedBeforeQ'), t('survey.severalAllowed'))}
          <OptionWrap>
            {USED_BEFORE.map((id) => (
              <OptionChip key={id} label={t(`survey.options.used_before.${id}`)} selected={usedBefore.includes(id)} onPress={() => setUsedBefore((l) => toggle(l, id))} />
            ))}
          </OptionWrap>
          {usedBefore.includes('other') ? otherInput(usedBeforeOther, setUsedBeforeOther) : null}
        </View>

        <View className="mb-5">
          {question(t('survey.disappointedQ'))}
          <OptionWrap>
            {DISAPPOINTED.map((id) => (
              <OptionChip
                key={id}
                label={t(`survey.options.disappointed.${id}`)}
                selected={disappointed === id}
                onPress={() => setDisappointed((cur) => (cur === id ? null : id))}
              />
            ))}
          </OptionWrap>
        </View>

        <View className="mb-5">
          {question(t('survey.improveQ'))}
          <TextInput
            value={improve}
            onChangeText={setImprove}
            placeholder={t('survey.improvePlaceholder')}
            multiline
            maxLength={1000}
            style={{ minHeight: 80, textAlignVertical: 'top' }}
          />
        </View>

        <View className="flex-row items-center justify-between gap-3 mb-2">
          <Text className="flex-1 text-sm text-theme-text">{t('survey.mayContact')}</Text>
          <Switch
            value={mayContact}
            onValueChange={setMayContact}
            trackColor={{ false: theme.border, true: theme.accentStrong }}
            ios_backgroundColor={theme.border}
          />
        </View>
        <Text className="text-[11px] text-theme-muted leading-relaxed">{t('survey.privacyNote')}</Text>
      </ScrollView>

      <View className="pt-3">
        {error ? <Text className="text-xs text-semantic-error mb-2 text-center">{t('survey.error')}</Text> : null}
        <Button label={t('survey.send')} onPress={send} isLoading={sending} disabled={!hasAnswer || sending} />
      </View>
    </BottomSheetModal>
  );
}
