import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';

import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { TextInput } from '../ui/TextInput';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { surveyApi, SurveyId } from '../../services/apiServices';
import { HEARD_FROM, OptionChip, OptionWrap, surveyMeta } from './surveyOptions';
import { SurveySheet } from './SurveySheet';

// Ask the server again after the app has been in the background this long, so the
// one-week questions turn up without a restart.
const REFRESH_AFTER_MS = 6 * 60 * 60 * 1000;
const THANKS_MS = 2500;

/**
 * The optional in-app survey on Home (server/services/survey.js). First "How did you
 * first hear about rooka?", one tap, right after onboarding. Once the account is a week
 * old, an invitation to four short questions about the first week, in SurveySheet.
 * Each can be closed for good with the ×. Hidden whenever the server can't be reached.
 */
export function HomeSurveyCard() {
  const { t, language } = useLanguage();
  const theme = useTheme();
  const [due, setDue] = useState<SurveyId[] | null>(null);
  const [heardFrom, setHeardFrom] = useState<string | null>(null);
  const [otherText, setOtherText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const [thanks, setThanks] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const lastFetch = useRef(0);
  const thanksTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** The surveys still due, or null when the server can't say (older server, offline). */
  const fetchDue = useCallback((): Promise<SurveyId[] | null> => {
    lastFetch.current = Date.now();
    return surveyApi.getDue().then(
      (res) => (Array.isArray(res?.due) ? res.due : []),
      () => null,
    );
  }, []);

  useEffect(() => {
    let alive = true;
    // A failed check keeps whatever the card showed; before any answer that means no card.
    const apply = (next: SurveyId[] | null) => {
      if (alive) setDue((prev) => next ?? prev ?? []);
    };
    fetchDue().then(apply);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - lastFetch.current > REFRESH_AFTER_MS) fetchDue().then(apply);
    });
    return () => {
      alive = false;
      sub.remove();
      if (thanksTimer.current) clearTimeout(thanksTimer.current);
    };
  }, [fetchDue]);

  const showThanks = () => {
    setThanks(true);
    if (thanksTimer.current) clearTimeout(thanksTimer.current);
    thanksTimer.current = setTimeout(() => setThanks(false), THANKS_MS);
  };

  const submit = async (survey: SurveyId, body: { answers?: Record<string, unknown>; dismissed?: boolean }) => {
    setSending(true);
    setError(false);
    try {
      const res = await surveyApi.submit(survey, { ...body, ...surveyMeta(language) });
      const next = Array.isArray(res?.due) ? res.due : (due || []).filter((s) => s !== survey);
      setDue(next);
      setHeardFrom(null);
      setOtherText('');
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setSending(false);
    }
  };

  const pickHeardFrom = async (option: string) => {
    if (sending) return;
    if (option === 'other') {
      setHeardFrom(heardFrom === 'other' ? null : 'other');
      return;
    }
    setHeardFrom(option);
    if (await submit('source_v1', { answers: { heard_from: option } })) showThanks();
  };

  const sendOther = async () => {
    if (await submit('source_v1', { answers: { heard_from: 'other', heard_from_other: otherText.trim() } })) showThanks();
  };

  const closeButton = (survey: SurveyId) => (
    <Pressable
      hitSlop={8}
      disabled={sending}
      onPress={() => submit(survey, { dismissed: true })}
      accessibilityRole="button"
      accessibilityLabel={t('common.close')}
      className="w-6 h-6 items-center justify-center rounded-full bg-theme-bg border border-theme-border"
    >
      <Ionicons name="close" size={13} color={theme.textSecondary} />
    </Pressable>
  );

  const errorLine = error ? <Text className="text-xs text-semantic-error mt-2">{t('survey.error')}</Text> : null;
  const current = due?.[0];

  if (thanks && current !== 'feedback_v1') {
    return (
      <Card>
        <View className="flex-row items-center gap-2">
          <Ionicons name="heart" size={16} color={theme.tint} />
          <Text className="text-sm font-bold text-theme-text">{t('survey.thanks')}</Text>
        </View>
      </Card>
    );
  }

  if (current === 'source_v1') {
    return (
      <Card>
        <View className="flex-row items-start gap-3 mb-3">
          <View className="flex-1">
            <Text className="text-sm font-extrabold text-theme-text">{t('survey.sourceTitle')}</Text>
            <Text className="text-xs text-theme-muted mt-1 leading-relaxed">{t('survey.sourceBody')}</Text>
          </View>
          {closeButton('source_v1')}
        </View>
        <OptionWrap>
          {HEARD_FROM.map((id) => (
            <OptionChip
              key={id}
              label={t(`survey.options.heard_from.${id}`)}
              selected={heardFrom === id}
              disabled={sending && heardFrom !== id}
              onPress={() => pickHeardFrom(id)}
            />
          ))}
        </OptionWrap>
        {heardFrom === 'other' ? (
          <View className="mt-3 gap-2">
            <TextInput
              value={otherText}
              onChangeText={setOtherText}
              placeholder={t('survey.otherPlaceholder')}
              maxLength={120}
              returnKeyType="send"
              onSubmitEditing={() => otherText.trim() && sendOther()}
            />
            <Button label={t('survey.send')} size="sm" onPress={sendOther} isLoading={sending} disabled={!otherText.trim()} />
          </View>
        ) : null}
        {errorLine}
      </Card>
    );
  }

  if (current === 'feedback_v1') {
    return (
      <>
        <Card>
          <View className="flex-row items-start gap-3">
            <View className="w-9 h-9 rounded-xl items-center justify-center bg-theme-accent-soft">
              <Ionicons name="chatbubbles-outline" size={18} color={theme.tint} />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-extrabold text-theme-text">
                {thanks ? t('survey.thanksNext') : t('survey.feedbackTitle')}
              </Text>
              <Text className="text-xs text-theme-muted mt-1 leading-relaxed">{t('survey.feedbackBody')}</Text>
            </View>
            {closeButton('feedback_v1')}
          </View>
          <View className="mt-3">
            <Button label={t('survey.feedbackCta')} size="sm" onPress={() => setSheetOpen(true)} disabled={sending} />
          </View>
          {errorLine}
        </Card>
        <SurveySheet
          visible={sheetOpen}
          onClose={() => setSheetOpen(false)}
          onSent={(next) => {
            setSheetOpen(false);
            setDue(next);
            showThanks();
          }}
        />
      </>
    );
  }

  return null;
}
