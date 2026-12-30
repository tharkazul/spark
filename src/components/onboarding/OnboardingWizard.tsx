import { Ionicons } from '@expo/vector-icons';
import { accentAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { track } from '../../services/analytics';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Easing,
  Image,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import Reanimated, {
  Easing as REasing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useKeyboardMotionContext } from '../../context/KeyboardMotionContext';
import { Language, useLanguage } from '../../context/LanguageContext';
import { usePlan } from '../../context/PlanStore';
import { useSeason } from '../../context/SeasonStore';
import { useUser } from '../../context/UserStore';
import { apiClient } from '../../services/apiClient';
import { planApi, racesApi, seasonApi } from '../../services/apiServices';
import { answerNotificationsQuestion, shouldAskForNotifications } from '../../services/notificationService';
import { dateOfBirthFromYear, maxHrFromBirthYear } from '../../utils/age';
import { translateFor } from '../../locales/i18n';
import { getCoachAvatarSource, getCoachDisplayName } from '../../utils/avatarUtils';
import { TodayActionButton } from '../home/today/TodayControls';
import { MarkdownText } from '../chat/MarkdownText';
import { EventDatePickerSheet } from '../ui/EventDatePickerSheet';
import { RaceNameField } from '../goal/RaceNameField';
import { EventType } from '../../types/season';
import { distanceChoices, pickedDistance, raceHints, RaceSuggestion } from '../../utils/racePick';
import { currentTrainingAnswer, CurrentTrainingUnit, rangeLabel } from '../../utils/currentTraining';
import { OnboardingAvailabilityCard, WeekAvailability } from './OnboardingAvailabilityCard';
import { BirthYearRoller } from './BirthYearRoller';
import { OnboardingCurrentTrainingCard } from './OnboardingCurrentTrainingCard';
import { OnboardingPlanCard, PlanAnswer } from './OnboardingPlanCard';
import { PlanOverview, planOverview } from '../../utils/planOverview';
import { markUsageNoticeShown } from '../../utils/usageNotice';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SUPPORTED_LANGUAGES: Array<{ code: Language; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'pt', label: 'Português' },
];

export type ChatItemType =
  | 'welcome_hero'
  | 'coach_text'
  | 'coach_typing'
  | 'user_text'
  | 'card_language'
  | 'card_persona'
  | 'card_gender'
  | 'card_about_you'
  | 'card_goal'
  | 'card_schedule'
  | 'card_current_training'
  | 'plan_building'
  | 'card_plan'
  | 'card_notifications'
  | 'card_integrations'
  | 'card_paywall';

export interface ChatNode {
  id: string;
  type: ChatItemType;
  text?: string;
  subtext?: string;
  data?: any;
  /** Which coach said it: choosing another coach later doesn't rewrite what was said before. */
  coachTone?: string;
}

function TypingDots() {
  const dots = useRef([
    new Animated.Value(0.25),
    new Animated.Value(0.25),
    new Animated.Value(0.25),
  ]).current;

  useEffect(() => {
    const anims = dots.map((dot, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 160),
          Animated.timing(dot, {
            toValue: 1,
            duration: 320,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(dot, {
            toValue: 0.25,
            duration: 320,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.delay((dots.length - 1 - i) * 160),
        ])
      )
    );
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, []);

  return (
    <View className="flex-row items-center" style={{ gap: 5, height: 26 }}>
      {dots.map((dot, i) => (
        <Animated.View
          key={i}
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: '#9CA3AF',
            opacity: dot,
          }}
        />
      ))}
    </View>
  );
}

const COACH_TONES = [
  { tone: 'Empathetic but demanding elite endurance coach.', label: 'onboarding.toneEmpatheticShort' },
  { tone: 'Strict with data, but with a dry, snarky British sense of humor.', label: 'onboarding.toneStrictShort' },
  { tone: 'Enthusiastic cheerleader, extremely positive and forgiving.', label: 'onboarding.toneCheerleaderShort' },
];

// Usage statistics names for the wizard's steps, in order.
const ONBOARDING_STEP_NAMES = ['welcome', 'language', 'coach_style', 'coach_gender', 'availability', 'about_you', 'goal', 'current_training'];

export default function OnboardingWizard() {
    const theme = useTheme();

  const { user, refreshUser, updateUser } = useUser();
  const { t, language, setLanguage } = useLanguage();
  const { refreshPlan } = usePlan();
  const { refresh: refreshSeason } = useSeason();

  // Onboarding Step Flow (0 = Welcome Hero, 1 = Language, 2 = Persona, 3 = Gender,
  // 4 = Training week (ROO-49), 5 = About you, 6 = Goal, 7 = Current training (ROO-67) -> Finalize,
  // then the plan overview (ROO-72) and the notifications question)
  const [currentStep, setCurrentStep] = useState(0);
  const totalSteps = 7;

  // Usage statistics: where athletes stop during onboarding.
  const onboardingStartedAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (onboardingStartedAtRef.current === null) onboardingStartedAtRef.current = Date.now();
    const step = ONBOARDING_STEP_NAMES[currentStep];
    if (step) track('onboarding_step_viewed', { step });
  }, [currentStep]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { height: keyboardHeight } = useKeyboardMotionContext();

  const keyboardStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(0, keyboardHeight.value - (Platform.OS === 'ios' ? 34 : 0))
  }));

  // Chat Feed timeline nodes
  const [timeline, setTimeline] = useState<ChatNode[]>([
    { id: 'node_welcome', type: 'welcome_hero' },
  ]);

  const chatScrollViewRef = useRef<ScrollView>(null);

  const scrollToBottom = () => {
    setTimeout(() => {
      chatScrollViewRef.current?.scrollToEnd({ animated: true });
    }, 150);
  };

  // A card can be taller than the screen: stop at the coach's question above it, not at the end.
  const lastCoachYRef = useRef(0);
  const contentHeightRef = useRef(0);
  const viewportHeightRef = useRef(0);
  // A card with pictures or a chart gets its height later: follow it for a moment.
  const followQuestionUntilRef = useRef(0);
  const showQuestion = () => {
    const end = Math.max(0, contentHeightRef.current - viewportHeightRef.current);
    chatScrollViewRef.current?.scrollTo({ y: Math.min(end, Math.max(0, lastCoachYRef.current - 16)), animated: true });
  };
  const lastCoachId = [...timeline].reverse().find((n) => n.type === 'coach_text')?.id;
  const scrollToQuestion = () => {
    followQuestionUntilRef.current = Date.now() + 1500;
    timeoutsRef.current.push(setTimeout(showQuestion, 250));
  };

  // --- Hero -> Chat handoff animation ---
  // The hero avatar visually "flies" from its big centered spot into the small
  // top-left slot it occupies as the first chat avatar, shrinking as it goes.
  // The headline/button/terms fade + drift up and out at the same time.
  const heroAvatarBoxRef = useRef<View>(null);
  // Invisible probe kept exactly where the small chat avatar will render
  // (same top/left as the first chat row's avatar), so we can measure the
  // real landing spot instead of guessing header height + padding.
  const chatAvatarProbeRef = useRef<View>(null);
  // The real first chat-row avatar, once it mounts — used to snap the clone
  // onto its exact final position/size right before fading, so any tiny
  // discrepancy between the probe estimate and reality can't show as a ghost.
  const firstChatAvatarRef = useRef<View>(null);
  const [isHeroTransitioning, setIsHeroTransitioning] = useState(false);

  const heroT = useSharedValue(0);
  const overlayOpacity = useSharedValue(0);
  const heroContentOpacity = useSharedValue(1);
  const heroContentTranslateY = useSharedValue(0);

  const avatarFromX = useSharedValue(0);
  const avatarFromY = useSharedValue(0);
  const avatarFromSize = useSharedValue(112);
  const avatarToX = useSharedValue(24);
  const avatarToY = useSharedValue(80);
  const avatarToSize = useSharedValue(40);

  const heroContentStyle = useAnimatedStyle(() => ({
    opacity: heroContentOpacity.value,
    transform: [{ translateY: heroContentTranslateY.value }],
  }));

  const avatarOverlayStyle = useAnimatedStyle(() => {
    const size = interpolate(heroT.value, [0, 1], [avatarFromSize.value, avatarToSize.value]);
    return {
      opacity: overlayOpacity.value,
      top: interpolate(heroT.value, [0, 1], [avatarFromY.value, avatarToY.value]),
      left: interpolate(heroT.value, [0, 1], [avatarFromX.value, avatarToX.value]),
      width: size,
      height: size,
      borderRadius: size / 2,
    };
  });

  const finalizeHeroHandoff = () => {
    startChatOnboarding();
    // Wait for the real chat avatar to actually commit to the native layout
    // (one rAF is often not enough on its own), then snap the clone onto its
    // exact measured rect before fading — removes any residual few-px offset
    // between the probe's estimate and where the real avatar actually lands.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (firstChatAvatarRef.current) {
          firstChatAvatarRef.current.measureInWindow((x, y, w) => {
            avatarToX.value = x;
            avatarToY.value = y;
            avatarToSize.value = w;
            overlayOpacity.value = withDelay(80, withTiming(0, { duration: 140 }));
          });
        } else {
          overlayOpacity.value = withDelay(80, withTiming(0, { duration: 140 }));
        }
      });
    });
  };

  const handleBeginPress = () => {
    if (isHeroTransitioning) return;
    markUsageNoticeShown(); // it's on this screen
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    if (!heroAvatarBoxRef.current || !chatAvatarProbeRef.current) {
      startChatOnboarding();
      return;
    }

    setIsHeroTransitioning(true);

    heroAvatarBoxRef.current.measureInWindow((fromX, fromY, fromWidth) => {
      avatarFromX.value = fromX;
      avatarFromY.value = fromY;
      avatarFromSize.value = fromWidth;

      chatAvatarProbeRef.current?.measureInWindow((toX, toY, toWidth) => {
        avatarToX.value = toX;
        avatarToY.value = toY;
        avatarToSize.value = toWidth;

        overlayOpacity.value = 1;
        heroContentOpacity.value = withTiming(0, { duration: 200, easing: REasing.out(REasing.quad) });
        heroContentTranslateY.value = withTiming(-14, { duration: 220, easing: REasing.out(REasing.quad) });

        heroT.value = withTiming(
          1,
          { duration: 480, easing: REasing.out(REasing.cubic) },
          (finished) => {
            if (finished) {
              runOnJS(finalizeHeroHandoff)();
            }
          }
        );
      });
    });
  };

  const [coachTone, setCoachTone] = useState(
    user?.coach_tone || ''
  );
  const coachName = (tone: string) => getCoachDisplayName({ coach_tone: tone, coach_name: user?.coach_name });
  /** A scripted line in the coach's own voice. Benjamin's is the plain key. */
  const coachLine = (key: string, tone: string) => {
    const name = coachName(tone);
    return t(`onboarding.${key}${name === 'Leon' || name === 'Elyanna' ? name : ''}`);
  };

  const WELCOME_MESSAGE = t('onboarding.welcomeMessage', { coach: coachName(coachTone) });
  const [typedText, setTypedText] = useState('');

  useEffect(() => {
    if (currentStep === 0) {
      setTypedText('');
      const words = WELCOME_MESSAGE.split(' ');
      let wordIndex = 0;

      const timer = setInterval(() => {
        if (wordIndex < words.length) {
          wordIndex++;
          setTypedText(words.slice(0, wordIndex).join(' '));
        } else {
          clearInterval(timer);
        }
      }, 100);

      return () => clearInterval(timer);
    }
  }, [currentStep, WELCOME_MESSAGE]);

  const [gender, setGender] = useState<string>(user?.gender || 'Prefer not to share');
  const [athleteContext, setAthleteContext] = useState(user?.athlete_context || '');
  const [coachReaction, setCoachReaction] = useState<string | null>(null);
  const contextDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [metrics, setMetrics] = useState<{ label: string; value: string }[]>([
    { label: 'FTP (Watts)', value: user?.athlete_metrics?.ftp?.toString() || '' },
    { label: '5k PB Time', value: (user?.athlete_metrics as any)?.five_k?.toString() || (user?.athlete_metrics as any)?.['5k']?.toString() || '' },
    { label: 'Resting HR', value: user?.athlete_metrics?.resting_hr?.toString() || '' },
  ]);

  // Returning athletes are walked back through the wizard to supply an age for
  // their training zones, so their saved availability is prefilled — this is a
  // review, not a re-entry.
  const savedAvailability = (user as any)?.trainingAvailability || (user as any)?.training_availability;
  const [availability, setAvailability] = useState<{ [day: string]: { available: boolean; maxMinutes: number } }>(() => {
    const parsed =
      typeof savedAvailability === 'string'
        ? (() => { try { return JSON.parse(savedAvailability); } catch { return null; } })()
        : savedAvailability;
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) return parsed;
    return {
    Mon: { available: true, maxMinutes: 60 },
    Tue: { available: true, maxMinutes: 60 },
    Wed: { available: true, maxMinutes: 60 },
    Thu: { available: true, maxMinutes: 60 },
    Fri: { available: true, maxMinutes: 60 },
    Sat: { available: true, maxMinutes: 60 },
    Sun: { available: true, maxMinutes: 60 },
  };
  });

  const isPastDateString = (dateStr?: string) => {
    if (!dateStr) return false;
    const parts = dateStr.split('-').map(Number);
    if (parts.length < 3 || parts.some(isNaN)) return false;
    const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return dateObj < today;
  };

  const [goalType, setGoalType] = useState<'race' | 'physiological'>('race');
  const [raceName, setRaceName] = useState(user?.target_event || '');
  const [raceDate, setRaceDate] = useState(() => {
    const existing = user?.event_date || '';
    return isPastDateString(existing) ? '' : existing;
  });
  // '' = worked out from the name on the server
  const [eventType, setEventType] = useState<EventType | ''>('');
  const [pickedRace, setPickedRace] = useState<RaceSuggestion | null>(null);
  const dateFromPickRef = useRef(false);
  const [targetMode, setTargetMode] = useState<'finish' | 'time'>('finish');
  const [targetValue, setTargetValue] = useState('');
  const [targetWeight, setTargetWeight] = useState('');
  // Age drives max HR (220 - age) and therefore the whole heart-rate zone
  // table, which is what every rooka score is now weighted by.
  // The year is kept rather than the age, so both follow every new year.
  const [birthYear, setBirthYear] = useState<number | null>(null);

  const [trainingUnit, setTrainingUnit] = useState<CurrentTrainingUnit>('h');

  // The plan overview (ROO-72). Once the plan is made, a changed answer makes it again.
  const [overview, setOverview] = useState<PlanOverview | null>(null);
  const [canChangePlan, setCanChangePlan] = useState(false);
  const planMadeRef = useRef(false);
  const currentTrainingRef = useRef<string | undefined>(undefined);

  const formatDateDisplay = (dateStr: string) => {
    if (!dateStr) return t('onboarding.raceDatePlaceholder') || 'Select Date';
    try {
      const parts = dateStr.split('-').map(Number);
      if (parts.length === 3) {
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        const loc = language === 'nl' ? 'nl-NL' : language === 'de' ? 'de-DE' : language === 'fr' ? 'fr-FR' : language === 'es' ? 'es-ES' : language === 'pt' ? 'pt-PT' : 'en-US';
        return d.toLocaleDateString(loc, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
      }
    } catch (e) {}
    return dateStr;
  };

  // The three-column month/day/year roller that used to live here has been
  // replaced by the Goals sheet (year stepper, month grid, day strip, quick
  // presets), so there is one event-date picker in the app rather than two.
  const [showDatePicker, setShowDatePicker] = useState(false);
  const currentYearNum = new Date().getFullYear();
  const startYear = Math.max(2026, currentYearNum);

  const handleConfirmDate = (dateStr: string) => {
    dateFromPickRef.current = false;
    setRaceDate(dateStr);
  };

  const openDatePickerModal = () => {
    setShowDatePicker(true);
  };

  const hints = raceHints(pickedRace, raceDate, eventType);

  const handlePickRace = (race: RaceSuggestion) => {
    Haptics.selectionAsync();
    setRaceName(race.name);
    setEventType(pickedDistance(race));
    setPickedRace(race);
    if (race.date) {
      setRaceDate(race.date);
      dateFromPickRef.current = true;
    }
  };

  const handleRaceNameChange = (text: string) => {
    setRaceName(text);
    if (pickedRace) {
      // Another name is another race: its date and distance no longer hold.
      setPickedRace(null);
      setEventType('');
      if (dateFromPickRef.current) setRaceDate('');
      dateFromPickRef.current = false;
    }
  };

  const handleAthleteContextChange = (text: string) => {
    setAthleteContext(text);
    if (contextDebounceRef.current) clearTimeout(contextDebounceRef.current);
    if (!text.trim() || text.trim().length < 6) {
      setCoachReaction(null);
      return;
    }
    contextDebounceRef.current = setTimeout(() => {
      const lower = text.toLowerCase();
      let reaction = t('onboarding.contextFeedbackDefault');
      setCoachReaction(reaction);
    }, 600);
  };

  const addMetricRow = () => {
    setMetrics([...metrics, { label: '', value: '' }]);
  };

  const handleDayDurationChange = (day: string, duration: number) => {
    setAvailability((prev) => ({
      ...prev,
      [day]: {
        available: duration > 0,
        maxMinutes: duration,
      },
    }));
  };

  const [isStreamingMessage, setIsStreamingMessage] = useState(false);
  const TYPING_NODE_ID = 'coach_typing_indicator';
  const BUILDING_NODE_ID = 'plan_building';
  const timeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const intervalsRef = useRef<ReturnType<typeof setInterval>[]>([]);

  useEffect(() => () => {
    timeoutsRef.current.forEach(clearTimeout);
    intervalsRef.current.forEach(clearInterval);
  }, []);

  const streamCoachMessage = (
    message: string,
    opts: { thinkingMs?: number; wordMs?: number; onDone?: () => void; tone?: string } = {}
  ) => {
    const { thinkingMs = 750, wordMs = 55, onDone, tone = coachTone } = opts;

    setTimeline((prev) => [...prev, { id: TYPING_NODE_ID, type: 'coach_typing', coachTone: tone }]);
    scrollToBottom();

    const t = setTimeout(() => {
      const coachNodeId = `coach_stream_${Date.now()}`;

      setTimeline((prev) => [
        ...prev.filter((n) => n.id !== TYPING_NODE_ID),
        { id: coachNodeId, type: 'coach_text', text: '', coachTone: tone },
      ]);
      scrollToBottom();

      const words = message.split(' ');
      let i = 0;

      const timer = setInterval(() => {
        if (i < words.length) {
          i++;
          const slice = words.slice(0, i).join(' ');
          setTimeline((prev) =>
            prev.map((n) => (n.id === coachNodeId ? { ...n, text: slice } : n))
          );
          scrollToBottom();
        } else {
          clearInterval(timer);
          setTimeline((prev) => prev.map((n) => (n.id === coachNodeId ? { ...n, data: { said: true } } : n)));
          onDone?.();
        }
      }, wordMs);

      intervalsRef.current.push(timer);
    }, thinkingMs);

    timeoutsRef.current.push(t);
  };

  const appendCoachPromptAndCard = (
    userText: string | null,
    coachMessage: string,
    cardType: ChatItemType,
    dataToMarkPrevious?: { type: ChatItemType; key: string; val: any },
    tone?: string
  ) => {
    setIsStreamingMessage(true);

    setTimeline((prev) => {
      let updated = [...prev];
      if (dataToMarkPrevious) {
        updated = updated.map((item) =>
          item.type === dataToMarkPrevious.type
            ? { ...item, data: { ...item.data, [dataToMarkPrevious.key]: dataToMarkPrevious.val } }
            : item
        );
      }
      if (userText) {
        updated.push({ id: `user_${Date.now()}`, type: 'user_text', text: userText });
      }
      return updated;
    });
    scrollToBottom();

    streamCoachMessage(coachMessage, {
      tone,
      onDone: () => {
        const t = setTimeout(() => {
          setTimeline((prev) => [
            ...prev,
            { id: `card_${cardType}_${Date.now()}`, type: cardType },
          ]);
          scrollToQuestion();
          setIsStreamingMessage(false);
        }, 300);
        timeoutsRef.current.push(t);
      },
    });
  };

  const appendCoachAckOnly = (userText: string, coachAck: string, tone?: string) => {
    setIsStreamingMessage(true);
    setTimeline((prev) => [
      ...prev,
      { id: `user_${Date.now()}`, type: 'user_text', text: userText },
    ]);
    scrollToBottom();
    streamCoachMessage(coachAck, { thinkingMs: 550, tone, onDone: () => setIsStreamingMessage(false) });
  };

  const startChatOnboarding = () => {
    setCurrentStep(1);
    setTimeline([
      {
        id: 'node_welcome_banner',
        type: 'coach_text',
        text: WELCOME_MESSAGE,
        coachTone,
      },
    ]);
    scrollToBottom();

    appendCoachPromptAndCard(null, t('onboarding.selectLanguagePrompt'), 'card_language');
  };

  /** Before continuing: the chat so far switches along. Afterwards: a change the coach confirms. */
  const handleSelectLanguageChoice = (code: Language, label: string) => {
    if (isStreamingMessage || code === language) return;
    Haptics.selectionAsync();
    setLanguage(code);

    if (currentStep === 1) {
      const coach = coachName(coachTone);
      setTimeline((prev) =>
        prev.map((item) =>
          item.type !== 'coach_text'
            ? item
            : {
                ...item,
                text:
                  item.id === 'node_welcome_banner'
                    ? translateFor(code, 'onboarding.welcomeMessage', { coach })
                    : translateFor(code, 'onboarding.selectLanguagePrompt'),
              }
        )
      );
      return;
    }
    appendCoachAckOnly(
      translateFor(code, 'onboarding.updatedLanguageUser', { lang: label }),
      translateFor(code, 'onboarding.updatedLanguageAck', { lang: label })
    );
  };

  const handleConfirmLanguage = () => {
    if (isStreamingMessage || currentStep !== 1) return;
    // Also when it's the phone's language and nothing was tapped: saves the choice
    setLanguage(language);
    setCurrentStep(2);
    const label = SUPPORTED_LANGUAGES.find((l) => l.code === language)?.label ?? language;
    appendCoachPromptAndCard(
      t('onboarding.selectedLanguageUser', { lang: label }),
      t('onboarding.coachLanguageAck'),
      'card_persona'
    );
  };

  const handleSelectPersonaChoice = (toneString: string, toneTitle: string) => {
    if (isStreamingMessage) return;
    setCoachTone(toneString);

    if (currentStep === 2) {
      setCurrentStep(3);
      appendCoachPromptAndCard(
        t('onboarding.selectedPersonaUser', { tone: toneTitle }),
        coachLine('genderPrompt', toneString),
        'card_gender',
        { type: 'card_persona', key: 'selected', val: toneTitle },
        toneString
      );
    } else {
      setTimeline((prev) =>
        prev.map((item) => (item.type === 'card_persona' ? { ...item, data: { selected: toneTitle } } : item))
      );
      if (planMadeRef.current) updateUser({ coach_tone: toneString });
      appendCoachAckOnly(
        t('onboarding.updatedPersonaUser', { tone: toneTitle }),
        t('onboarding.updatedPersonaAck', { coach: coachName(toneString) }),
        toneString
      );
    }
  };

  const handleSelectGenderChoice = (genderVal: string, genderLabel: string) => {
    if (isStreamingMessage) return;
    setGender(genderVal);

    if (currentStep === 3) {
      setCurrentStep(4);
      appendCoachPromptAndCard(
        t('onboarding.selectedGenderUser', { gender: genderLabel }),
        coachLine('availabilityPrompt', coachTone),
        'card_schedule',
        { type: 'card_gender', key: 'selected', val: genderVal }
      );
    } else {
      setTimeline((prev) =>
        prev.map((item) => (item.type === 'card_gender' ? { ...item, data: { selected: genderVal } } : item))
      );
      if (planMadeRef.current) updateUser({ gender: genderVal } as any);
      appendCoachAckOnly(
        t('onboarding.updatedGenderUser', { gender: genderLabel }),
        t('onboarding.updatedGenderAck', { gender: genderLabel })
      );
    }
  };

  const handleConfirmAvailability = (week: WeekAvailability, summary: string) => {
    if (isStreamingMessage || isSubmitting) return;
    setAvailability(week);
    if (planMadeRef.current) {
      track('onboarding_plan_changed', { answer: 'days' });
      markCompleted('card_schedule');
      remakePlan(summary, week);
    } else if (currentStep === 4) {
      setCurrentStep(5);
      appendCoachPromptAndCard(summary, coachLine('contextPrompt', coachTone), 'card_about_you', {
        type: 'card_schedule',
        key: 'completed',
        val: true,
      });
    } else {
      appendCoachAckOnly(summary, t('onboarding.availabilityUpdatedAck'));
    }
  };

  const markCompleted = (type: ChatItemType) =>
    setTimeline((prev) => prev.map((n) => (n.type === type ? { ...n, data: { ...n.data, completed: true } } : n)));

  /** An answer on the plan overview was tapped: the coach asks that question again. */
  const handleChangeAnswer = (answer: PlanAnswer) => {
    if (isStreamingMessage || isSubmitting) return;
    Haptics.selectionAsync();
    const card: ChatItemType = answer === 'days' ? 'card_schedule' : 'card_goal';
    // One card for each question: the one further up would show the old answer.
    setTimeline((prev) => prev.filter((n) => n.type !== 'card_plan' && n.type !== card));
    appendCoachPromptAndCard(
      t(answer === 'days' ? 'onboarding.planChangeDaysUser' : 'onboarding.planChangeGoalUser'),
      t('onboarding.planChangeAck'),
      card
    );
  };

  const remakePlan = (userText: string | null, week: WeekAvailability = availability) => {
    setTimeline((prev) => [
      ...prev.filter((n) => n.type !== 'card_plan' && n.type !== 'card_notifications'),
      ...(userText ? [{ id: `user_${Date.now()}`, type: 'user_text' as const, text: userText }] : []),
    ]);
    handleCompleteSetup(week);
  };

  const askNotificationsOrFinish = async () => {
    if (await shouldAskForNotifications()) {
      appendCoachPromptAndCard(null, coachLine('notificationsPrompt', coachTone), 'card_notifications');
    } else {
      await finishOnboarding();
    }
  };

  const handleStartPlan = async () => {
    if (isStreamingMessage || isSubmitting) return;
    Haptics.selectionAsync();
    track('onboarding_plan_started');
    markCompleted('card_plan');
    setIsSubmitting(true);
    try {
      await askNotificationsOrFinish();
    } finally {
      setIsSubmitting(false);
    }
  };

  /** What the server planned, or null: then onboarding goes on without the overview. */
  const loadOverview = async (): Promise<PlanOverview | null> => {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000));
    const load = async () => {
      const [season, plan] = await Promise.all([seasonApi.getSeason(), planApi.getMicroPlan()]);
      return planOverview(season?.season, plan, new Date().toLocaleDateString('en-CA'));
    };
    return Promise.race([load().catch(() => null), timeout]);
  };

  /** "Marathon · finish", "Marathon · 3:45", the name of another goal, or "No race yet". */
  const goalLabel = (): string => {
    if (goalType !== 'race') return raceName.trim() || (targetWeight ? `${targetWeight} kg` : t('onboarding.planNoGoal'));
    if (!raceName.trim()) return t('onboarding.planNoGoal');
    const target = targetMode === 'time' && targetValue.trim() ? targetValue.trim() : t('onboarding.planGoalFinish');
    const event = overview?.season ? t(`goal.event_${overview.season.eventType.replace('.', '_')}`) : raceName.trim();
    return `${event} · ${target}`;
  };

  /** The plan is saved; marks the account as onboarded and opens the chat. */
  const finishOnboarding = async () => {
    try {
      await updateUser({ onboarding_completed: true } as any);
    } catch (_) {}
    // The plan and season were loaded at login, before this wizard made them.
    refreshSeason().catch(() => {}); // not waited for: only the Goal page needs it
    await Promise.all([refreshUser(), refreshPlan().catch(() => {})]);
    router.replace('/(tabs)/coach');
  };

  const handleNotificationsAnswer = async (yes: boolean) => {
    if (isStreamingMessage || isSubmitting) return;
    Haptics.selectionAsync();
    setIsSubmitting(true);
    try {
      await answerNotificationsQuestion(yes);
      await finishOnboarding();
    } catch (err) {
      console.error('Finish onboarding error:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmAboutYou = () => {
    if (isStreamingMessage || currentStep !== 5) return;
    Haptics.selectionAsync();
    setCurrentStep(6);
    const said = [athleteContext.trim(), birthYear ? t('onboarding.birthYearUser', { year: birthYear }) : '']
      .filter(Boolean)
      .join('\n');
    appendCoachPromptAndCard(said || null, coachLine('goalPrompt', coachTone), 'card_goal', {
      type: 'card_about_you',
      key: 'completed',
      val: true,
    });
  };

  const handleConfirmGoal = async () => {
    if (isStreamingMessage || isSubmitting) return;
    if (planMadeRef.current) {
      track('onboarding_plan_changed', { answer: 'goal' });
      markCompleted('card_goal');
      remakePlan([raceName.trim(), raceDate ? formatDateDisplay(raceDate) : ''].filter(Boolean).join(' · ') || null);
      return;
    }
    if (currentStep !== 6) return;
    setIsSubmitting(true);
    const unit = await currentTrainingUnit();
    setIsSubmitting(false);
    setTrainingUnit(unit);
    setCurrentStep(7);
    const said = [raceName.trim(), raceDate ? formatDateDisplay(raceDate) : ''].filter(Boolean).join(' · ');
    appendCoachPromptAndCard(said || null, coachLine('currentTrainingPrompt', coachTone), 'card_current_training', {
      type: 'card_goal',
      key: 'completed',
      val: true,
    });
  };

  /** Running races are asked in km. The server reads the distance from a name; without it, hours. */
  const currentTrainingUnit = async (): Promise<CurrentTrainingUnit> => {
    if (goalType !== 'race') return 'h';
    if (eventType) return ['5k', '10k', 'half', 'marathon'].includes(eventType) ? 'km' : 'h';
    if (!raceName.trim()) return 'h';
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500));
    const type = await Promise.race([racesApi.type(raceName.trim()).catch(() => null), timeout]);
    return type?.unit === 'km' ? 'km' : 'h';
  };

  const handleBuildPlan = async (range: string | null) => {
    if (isStreamingMessage || isSubmitting) return;
    Haptics.selectionAsync();
    if (range) {
      setTimeline((prev) => [
        ...prev,
        {
          id: `user_${Date.now()}`,
          type: 'user_text',
          text: t('onboarding.currentTrainingUser', { amount: rangeLabel(range, trainingUnit) }),
        },
      ]);
      scrollToBottom();
    }
    currentTrainingRef.current = currentTrainingAnswer(range, trainingUnit);
    markCompleted('card_current_training');
    await handleCompleteSetup();
  };

  /** Makes the plan, or makes it again after a changed answer, and shows the overview. */
  const handleCompleteSetup = async (week: WeekAvailability = availability) => {
    setIsSubmitting(true);
    const again = planMadeRef.current;
    const race = goalType === 'race' && raceDate ? raceName.trim() : '';
    setTimeline((prev) => [
      ...prev,
      {
        id: BUILDING_NODE_ID,
        type: 'plan_building',
        text: race ? t('onboarding.planBuildingRace', { race }) : t('onboarding.planBuilding'),
        coachTone,
      },
    ]);
    scrollToBottom();
    // Long enough to read the line, however fast the server is
    const readable = new Promise((resolve) => setTimeout(resolve, 1200));

    try {
      const formattedMetricsContext = metrics
        .filter((m) => m.label.trim() && m.value.trim())
        .map((m) => `${m.label}: ${m.value}`)
        .join(', ');

      let cleanContext = athleteContext.trim();
      if (cleanContext.startsWith('Endurance athlete.')) {
        cleanContext = cleanContext.replace(/^Endurance athlete\.\s*/, '');
      }
      if (cleanContext.includes('[Metrics:')) {
        cleanContext = cleanContext.replace(/\s*\[Metrics:.*?\]/, '');
        cleanContext = cleanContext.trim();
      }
      if (cleanContext === 'Endurance athlete.') {
        cleanContext = '';
      }

      const eventName = raceName || (goalType === 'physiological' ? t('seasonPlan.healthGoal') : undefined);
      const generatedContext = eventName
        ? `Endurance athlete preparing for ${eventName}.`
        : 'Endurance athlete.';

      const fullContext = cleanContext
        ? `${cleanContext}${formattedMetricsContext ? `\n[Metrics: ${formattedMetricsContext}]` : ''}`
        : formattedMetricsContext
          ? `${generatedContext} [Metrics: ${formattedMetricsContext}]`
          : generatedContext;

      try {
        const result = await apiClient<{ canRevise?: boolean }>('/api/onboarding/finalize', {
          method: 'POST',
          body: JSON.stringify({
            coachTone,
            athleteContext: fullContext,
            trainingAvailability: week,
            currentTraining: currentTrainingRef.current,
            revise: again || undefined,
            gender,
            targetEvent: raceName || (goalType === 'physiological' ? t('seasonPlan.healthGoal') : undefined),
            eventDate: raceDate || undefined,
            goalType,
            goal_type: goalType,
            eventType: goalType === 'race' && eventType ? eventType : undefined,
            targetMode,
            target_mode: targetMode,
            targetValue: targetValue || undefined,
            target_value: targetValue || undefined,
            targetWeight: targetWeight ? parseFloat(targetWeight) : undefined,
            target_weight: targetWeight ? parseFloat(targetWeight) : undefined,
            dateOfBirth: birthYear ? dateOfBirthFromYear(birthYear) : undefined,
            language: language || 'en',
          }),
        });
        setCanChangePlan(result?.canRevise === true);
      } catch (e) {
        console.warn('Finalize onboarding call warning:', e);
        await updateUser({
          coach_tone: coachTone,
          athlete_context: fullContext,
          training_availability: week as any,
          gender: gender,
          target_event: raceName || (goalType === 'physiological' ? t('seasonPlan.healthGoal') : undefined),
          event_date: raceDate || undefined,
          goal_type: goalType,
          event_type: goalType === 'race' && eventType ? eventType : undefined,
          target_mode: targetMode,
          target_value: targetValue || undefined,
          target_weight: targetWeight ? parseFloat(targetWeight) : undefined,
        } as any);
      }

      planMadeRef.current = true;
      if (!again) {
        track('onboarding_completed', { seconds: Math.round((Date.now() - (onboardingStartedAtRef.current ?? Date.now())) / 1000) });
      }
      const [made] = await Promise.all([loadOverview(), readable]);
      setTimeline((prev) => prev.filter((n) => n.id !== BUILDING_NODE_ID));
      setOverview(made);
      if (made) {
        if (!again) track('onboarding_step_viewed', { step: 'plan_overview' });
        appendCoachPromptAndCard(null, coachLine('planPrompt', coachTone), 'card_plan');
      } else {
        await askNotificationsOrFinish();
      }
    } catch (err: any) {
      console.error('Onboarding save error:', err);
      setTimeline((prev) => prev.filter((n) => n.id !== BUILDING_NODE_ID));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <SafeAreaView className="flex-1 bg-theme-bg" edges={['top', 'bottom']}>
        {/* Event date picker — the same sheet the Goals tab uses. */}
        <EventDatePickerSheet
          visible={showDatePicker}
          value={raceDate}
          onClose={() => setShowDatePicker(false)}
          onConfirm={handleConfirmDate}
          title={t('onboarding.selectTargetDateModalTitle')}
          previewLabel={t('onboarding.selectTargetDateModalTitle')}
          confirmLabel={t('onboarding.confirmDateBtn')}
          pastWarning={t('onboarding.dateInPastWarning')}
          disallowPast
          minYear={startYear}
        />

        {/* Header Stepper Bar */}
        <View className="px-6 pt-4 pb-3 border-b border-theme-border flex-row items-center justify-between">
          <View className="flex-row items-center gap-2">
            <View className="w-9 h-9 items-center justify-center">
              <Image
                source={require('../../../assets/images/logo-mark.png')}
                style={{ width: 36, height: 36 }}
                resizeMode="contain"
                accessibilityLabel="rooka"
              />
            </View>
            <View>
              <Text className="text-theme-text text-xl font-bold font-barlow tracking-tight">rooka</Text>
              <Text className="text-theme-muted text-xs">
                {currentStep === 0 ? t('seasonPlan.aiEnduranceCoach') : t('onboarding.stepOf', { current: currentStep, total: totalSteps })}
              </Text>
            </View>
          </View>

          {currentStep >= 1 && (
            <View className="flex-row gap-1">
              {Array.from({ length: totalSteps }).map((_, idx) => (
                <View
                  key={idx}
                  style={
                    idx + 1 === currentStep
                      ? { backgroundColor: theme.tint }
                      : idx + 1 < currentStep
                        ? { backgroundColor: accentAlpha(0.5) }
                        : undefined
                  }
                  className={`h-2 rounded-full bg-theme-border ${idx + 1 === currentStep ? 'w-6' : 'w-2'
                    }`}
                />
              ))}
            </View>
          )}
        </View>

        {/* Main Chat Scroll Container */}
        <Reanimated.View
          style={[{ flex: 1 }, keyboardStyle]}
          className="flex-1"
        >
          {/* Invisible probe marking exactly where the first chat row's avatar
            renders (px-6 pt-4, 40x40) — measured live so the hero avatar has
            an accurate landing target instead of a guessed offset. */}
          <View
            ref={chatAvatarProbeRef}
            pointerEvents="none"
            style={{ position: 'absolute', top: 16, left: 24, width: 40, height: 40, opacity: 0 }}
          />
          <ScrollView
            ref={chatScrollViewRef}
            className="flex-1 px-6 pt-4"
            contentContainerStyle={{ paddingBottom: 140 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onLayout={(e) => {
              viewportHeightRef.current = e.nativeEvent.layout.height;
            }}
            onContentSizeChange={(_, h) => {
              contentHeightRef.current = h;
              if (Date.now() < followQuestionUntilRef.current) showQuestion();
            }}
          >
            {timeline.map((node) => {
              if (node.type === 'welcome_hero' && currentStep === 0) {
                return (
                  <View key={node.id} className="items-center justify-center py-10 my-auto">
                    <View className="relative mb-6" style={{ opacity: isHeroTransitioning ? 0 : 1 }}>
                      <View
                        ref={heroAvatarBoxRef}
                        className="w-28 h-28 rounded-full items-center justify-center overflow-hidden bg-theme-bg"
                      >
                        <Image
                          source={getCoachAvatarSource(coachTone)}
                          className="w-full h-full"
                        />
                      </View>
                    </View>

                    <Reanimated.View style={heroContentStyle} className="w-full items-center">
                      <View className="w-full mb-8">
                        <Text className="text-theme-text text-xl leading-[32px] font-semibold">
                          {typedText}
                          {typedText.length < WELCOME_MESSAGE.length && (
                            <Text className="text-theme-accent">▌</Text>
                          )}
                        </Text>
                      </View>

                      <Pressable
                        onPress={handleBeginPress}
                        disabled={isHeroTransitioning}
                        className="w-full py-4 rounded-2xl bg-theme-accent-strong items-center justify-center flex-row gap-2 active:opacity-90"
                      >
                        <Text className="text-white font-extrabold text-lg">{t('onboarding.meetCoachBegin')}</Text>
                        <Ionicons name="arrow-forward" size={22} color="#FFFFFF" />
                      </Pressable>

                      <View className="mt-6 px-2 items-center">
                        <Text className="text-theme-muted text-xs text-center leading-relaxed">
                          {t('onboarding.agreeToTerms')}{' '}
                          <Text
                            onPress={() => Linking.openURL('https://rooka.io/terms')}
                            className="text-theme-accent font-semibold underline"
                          >
                            {t('onboarding.termsOfService')}
                          </Text>
                          {' '}{t('onboarding.andAcknowledge')}{' '}
                          <Text
                            onPress={() => Linking.openURL('https://rooka.io/privacy')}
                            className="text-theme-accent font-semibold underline"
                          >
                            {t('onboarding.privacyPolicy')}
                          </Text>
                          {t('onboarding.termsDisclaimer')}
                        </Text>
                        <Text className="text-theme-muted text-xs text-center leading-relaxed mt-3">
                          {t('usageStats.welcomeNote')}
                        </Text>
                      </View>
                    </Reanimated.View>
                  </View>
                );
              }

              if (node.type === 'coach_typing' || node.type === 'plan_building') {
                return (
                  <View key={node.id} className="flex-row items-start gap-3 mb-4 pr-4">
                    <View className="relative">
                      <Image
                        source={getCoachAvatarSource(node.coachTone)}
                        className="w-10 h-10 rounded-full"
                      />
                    </View>
                    <View className="flex-1 mt-1 justify-center min-h-[40px]">
                      <View className="flex-row items-center gap-1.5 mb-1">
                        <Text className="text-theme-text font-extrabold text-xs font-rajdhani">{coachName(node.coachTone ?? '')}</Text>
                      </View>
                      {node.text ? <Text className="text-theme-muted text-sm mb-1">{node.text}</Text> : null}
                      <TypingDots />
                    </View>
                  </View>
                );
              }

              if (node.type === 'coach_text') {
                if (!node.text?.trim()) return null;
                return (
                  <View
                    key={node.id}
                    className="flex-row items-start gap-3 mb-4 pr-4"
                    onLayout={(e) => {
                      if (node.id === lastCoachId) lastCoachYRef.current = e.nativeEvent.layout.y;
                    }}
                  >
                    <View className="relative" ref={node.id === 'node_welcome_banner' ? firstChatAvatarRef : undefined}>
                      <Image
                        source={getCoachAvatarSource(node.coachTone)}
                        className="w-10 h-10 rounded-full"
                      />
                    </View>
                    <View className="flex-1 mt-1">
                      <View className="flex-row items-center gap-1.5 mb-1">
                        <Text className="text-theme-text font-extrabold text-xs font-rajdhani">{coachName(node.coachTone ?? '')}</Text>
                      </View>
                      {/* A new key once it's all said: iOS can keep showing the text from a word or two earlier */}
                      <MarkdownText key={node.data?.said ? 'said' : 'saying'} content={node.text || ''} isUser={false} />
                    </View>
                  </View>
                );
              }

              if (node.type === 'user_text') {
                return (
                  <View key={node.id} className="flex-row justify-end mb-7 pl-12">
                    <View className="bg-theme-accent-strong rounded-2xl rounded-br-sm px-4 py-2.5 max-w-[80%] shadow-sm">
                      <Text className="text-white font-medium text-base leading-[24px]">{node.text}</Text>
                    </View>
                  </View>
                );
              }

              if (node.type === 'card_language') {
                return (
                  <View
                    key={node.id}
                    className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-3 shadow-sm"
                    style={currentStep === 1 ? { borderColor: accentAlpha(0.5) } : undefined}
                  >
                    <View className="flex-row flex-wrap justify-between gap-y-2.5">
                      {SUPPORTED_LANGUAGES.map((lang) => {
                        const active = language === lang.code;
                        return (
                          <Pressable
                            key={lang.code}
                            disabled={isStreamingMessage}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: active }}
                            style={[
                              { width: '48.5%' },
                              active && { borderColor: theme.tint, backgroundColor: accentAlpha(0.1) },
                            ]}
                            onPress={() => handleSelectLanguageChoice(lang.code, lang.label)}
                            className="py-3 px-3 rounded-control border flex-row items-center justify-center gap-2 active:bg-theme-card bg-theme-bg border-theme-border shadow-sm"
                          >
                            <Text className="text-xs font-bold text-theme-text">{lang.label}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    {currentStep === 1 && (
                      <Pressable
                        onPress={handleConfirmLanguage}
                        disabled={isStreamingMessage}
                        className="w-full py-3.5 rounded-xl bg-theme-accent-strong items-center active:opacity-90"
                      >
                        <Text className="text-white font-bold text-sm">{t('onboarding.languageContinueBtn')}</Text>
                      </Pressable>
                    )}
                  </View>
                );
              }

              if (node.type === 'card_persona') {
                const isSelected = !!node.data?.selected;
                return (
                  <View
                    key={node.id}
                    className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-3 shadow-sm"
                    style={!isSelected ? { borderColor: accentAlpha(0.5) } : undefined}
                  >
                    <Text className="text-theme-text font-bold text-sm">{t('onboarding.chooseToneTitle')}</Text>

                    {COACH_TONES.map(({ tone, label }) => {
                      const title = t(label as any);
                      return (
                        <Pressable
                          key={tone}
                          disabled={isStreamingMessage}
                          onPress={() => handleSelectPersonaChoice(tone, title)}
                          accessibilityRole="button"
                          className="p-3 rounded-xl border border-theme-border bg-theme-bg flex-row items-center gap-3"
                          style={
                            node.data?.selected === title
                              ? { borderColor: theme.tint, backgroundColor: accentAlpha(0.1) }
                              : undefined
                          }
                        >
                          <View className="w-12 h-12 rounded-full overflow-hidden border border-theme-border bg-theme-bg">
                            <Image source={getCoachAvatarSource(tone)} className="w-full h-full" />
                          </View>
                          <Text className="flex-1 text-theme-text font-bold text-sm">{title}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                );
              }

              if (node.type === 'card_gender') {
                const selectedGender = node.data?.selected || gender;
                return (
                  <View
                    key={node.id}
                    className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-3 shadow-sm"
                  >
                    <Text className="text-theme-text font-bold text-sm">{t('onboarding.genderTitle')}</Text>
                    <Text className="text-theme-muted text-xs">
                      {t('onboarding.genderSubtitle')}
                    </Text>

                    <View className="gap-2.5 mt-1">
                      {[
                        { label: t('onboarding.genderMale'), val: 'Male', icon: 'male-outline', desc: t('onboarding.genderMaleDesc') },
                        { label: t('onboarding.genderFemale'), val: 'Female', icon: 'female-outline', desc: t('onboarding.genderFemaleDesc') },
                        { label: t('onboarding.genderPreferNot'), val: 'Prefer not to share', icon: 'shield-outline', desc: t('onboarding.genderPreferNotDesc') },
                      ].map((opt) => (
                        <Pressable
                          key={opt.val}
                          disabled={isStreamingMessage}
                          onPress={() => handleSelectGenderChoice(opt.val, opt.label)}
                          className="p-3.5 rounded-xl border border-theme-border bg-theme-bg"
                          style={
                            selectedGender === opt.val
                              ? { borderColor: theme.tint, backgroundColor: accentAlpha(0.1) }
                              : undefined
                          }
                        >
                          <View className="flex-row items-center">
                            <View className="w-9 h-9 rounded-full bg-theme-accent/20 items-center justify-center mr-3">
                              <Ionicons name={opt.icon as any} size={18} color={theme.tint} />
                            </View>
                            <View className="flex-1">
                              <Text className="text-theme-text font-bold text-xs">{opt.label}</Text>
                              <Text className="text-theme-muted text-xs mt-0.5">{opt.desc}</Text>
                            </View>
                            {selectedGender === opt.val && (
                              <Ionicons name="checkmark-circle" size={18} color={theme.tint} />
                            )}
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                );
              }

              if (node.type === 'card_schedule') {
                return (
                  <OnboardingAvailabilityCard
                    key={node.id}
                    saved={availability}
                    disabled={isStreamingMessage || isSubmitting}
                    completed={!!node.data?.completed}
                    onNext={handleConfirmAvailability}
                  />
                );
              }

              if (node.type === 'card_about_you') {
                const isCompleted = !!node.data?.completed;
                return (
                  <View
                    key={node.id}
                    className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-4 shadow-sm"
                    style={!isCompleted ? { borderColor: accentAlpha(0.5) } : undefined}
                  >
                    <Text className="text-theme-text font-bold text-sm">{t('onboarding.contextTitle')}</Text>

                    <TextInput
                      editable={!isStreamingMessage}
                      multiline
                      numberOfLines={4}
                      value={athleteContext}
                      onChangeText={handleAthleteContextChange}
                      placeholder={t('onboarding.contextPlaceholder')}
                      placeholderTextColor={theme.textSecondary}
                      className="p-4 bg-theme-bg border border-theme-border rounded-xl text-theme-text text-xs min-h-[90px]"
                      style={{ textAlignVertical: 'top' }}
                    />

                    <View className="gap-2">
                      <Text className="text-theme-text font-semibold text-xs">{t('onboarding.birthYearTitle')}</Text>
                      <BirthYearRoller
                        value={birthYear}
                        onChange={setBirthYear}
                        disabled={isStreamingMessage}
                        label={t('onboarding.birthYearTitle')}
                      />
                      <Text className="text-theme-muted text-xs text-center">
                        {birthYear
                          ? t('onboarding.birthYearMaxHr', { bpm: maxHrFromBirthYear(birthYear) })
                          : t('onboarding.birthYearHint')}
                      </Text>
                    </View>

                    <Pressable
                      disabled={isCompleted || isStreamingMessage}
                      onPress={handleConfirmAboutYou}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: isCompleted }}
                      style={isCompleted ? { opacity: 0.5 } : undefined}
                      className="w-full py-3.5 bg-theme-accent-strong rounded-xl items-center justify-center"
                    >
                      <Text className="text-white font-bold text-sm">{t('onboarding.availabilityNextBtn')}</Text>
                    </Pressable>
                  </View>
                );
              }

              if (node.type === 'card_goal') {
                const isCompleted = !!node.data?.completed;
                return (
                  <View
                    key={node.id}
                    className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-4 shadow-sm"
                    style={!isCompleted ? { borderColor: accentAlpha(0.5) } : undefined}
                  >
                    <Text className="text-theme-text font-bold text-sm">{t('onboarding.targetEventTitle')}</Text>
                    <View className="gap-3">

                      {/* GOAL TYPE SELECTOR: RACE vs PHYSIOLOGICAL */}
                      <View className="flex-row bg-theme-inset p-1 rounded-xl">
                        <Pressable
                          disabled={isStreamingMessage}
                          onPress={() => {
                            Haptics.selectionAsync();
                            setGoalType('race');
                          }}
                          className={`flex-1 py-1.5 rounded-lg items-center flex-row justify-center ${
                            goalType === 'race' ? 'bg-theme-card dark:bg-theme-border' : 'bg-transparent'
                          }`}
                        >
                          <Ionicons
                            name="flag-outline"
                            size={13}
                            color={goalType === 'race' ? theme.text : theme.textSecondary}
                          />
                          <Text
                            className={`text-xs font-bold ml-1.5 ${
                              goalType === 'race' ? 'text-theme-text' : 'text-theme-muted'
                            }`}
                          >
                            {t('onboarding.goalTypeRace')}
                          </Text>
                        </Pressable>

                        <Pressable
                          disabled={isStreamingMessage}
                          onPress={() => {
                            Haptics.selectionAsync();
                            setGoalType('physiological');
                          }}
                          className={`flex-1 py-1.5 rounded-lg items-center flex-row justify-center ${
                            goalType === 'physiological' ? 'bg-theme-card dark:bg-theme-border' : 'bg-transparent'
                          }`}
                        >
                          <Ionicons
                            name="fitness-outline"
                            size={13}
                            color={goalType === 'physiological' ? theme.text : theme.textSecondary}
                          />
                          <Text
                            className={`text-xs font-bold ml-1.5 ${
                              goalType === 'physiological' ? 'text-theme-text' : 'text-theme-muted'
                            }`}
                          >
                            {t('onboarding.goalTypePhysiological')}
                          </Text>
                        </Pressable>
                      </View>

                      {goalType === 'race' ? (
                        <>
                          {/* Race Event Name */}
                          <View className="gap-1">
                            <Text className="text-xs font-bold text-theme-muted">
                              {t('onboarding.raceNameLabel')}
                            </Text>
                            <RaceNameField
                              value={raceName}
                              label={t('onboarding.raceNameLabel')}
                              placeholder={t('onboarding.raceNamePlaceholder')}
                              disabled={isStreamingMessage}
                              formatDate={formatDateDisplay}
                              onChangeText={handleRaceNameChange}
                              onPick={handlePickRace}
                            />
                          </View>

                          {/* Race Date */}
                          <View className="gap-1">
                            <Text className="text-xs font-bold text-theme-muted">
                              {t('onboarding.raceDateLabel')}
                            </Text>
                            <Pressable
                              disabled={isStreamingMessage}
                              onPress={openDatePickerModal}
                              className="w-full p-2.5 bg-theme-card border border-theme-border rounded-control flex-row items-center justify-between"
                            >
                              <Text
                                className={
                                  raceDate
                                    ? 'text-theme-text text-xs font-bold'
                                    : 'text-theme-muted text-xs font-bold'
                                }
                              >
                                {formatDateDisplay(raceDate)}
                              </Text>
                              <Ionicons name="calendar-outline" size={15} color={theme.tint} />
                            </Pressable>
                            {hints.includes('noDate') ? (
                              <Text className="text-xs text-theme-muted">{t('onboarding.raceNoDateHint')}</Text>
                            ) : null}
                            {hints.includes('days') && pickedRace?.date && pickedRace.lastDay ? (
                              <Text className="text-xs text-theme-muted">
                                {t('onboarding.raceDaysHint', {
                                  from: formatDateDisplay(pickedRace.date),
                                  to: formatDateDisplay(pickedRace.lastDay),
                                })}
                              </Text>
                            ) : null}
                          </View>

                          {/* Distance: drives the season plan */}
                          {raceName.trim().length >= 3 ? (
                            <View className="gap-1.5">
                              <Text className="text-xs font-bold text-theme-muted">{t('onboarding.raceDistanceLabel')}</Text>
                              <View className="flex-row flex-wrap gap-1.5">
                                {distanceChoices(pickedRace).map((type) => {
                                  const selected = eventType === type;
                                  return (
                                    <Pressable
                                      key={type}
                                      disabled={isStreamingMessage}
                                      accessibilityRole="button"
                                      accessibilityState={{ selected }}
                                      onPress={() => {
                                        Haptics.selectionAsync();
                                        setEventType(selected ? '' : type);
                                      }}
                                      className={`px-3 py-2 rounded-full border ${
                                        selected ? 'bg-theme-accent/15 border-theme-accent' : 'bg-theme-card border-theme-border'
                                      }`}
                                    >
                                      <Text className={`text-xs font-bold ${selected ? 'text-theme-accent' : 'text-theme-text'}`}>
                                        {t(`goal.event_${type.replace('.', '_')}` as any)}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                              </View>
                              {!eventType ? (
                                <Text className="text-xs text-theme-muted">
                                  {hints.includes('distance') ? t('onboarding.raceDistanceHint') : t('goal.eventTypeAuto')}
                                </Text>
                              ) : null}
                            </View>
                          ) : null}

                          {/* Target Selection: Finish vs Time */}
                          <View className="gap-1.5">
                            <Text className="text-xs font-bold text-theme-muted">
                              {t('onboarding.raceTargetLabel')}
                            </Text>
                            <View className="flex-row gap-2">
                              <Pressable
                                disabled={isStreamingMessage}
                                onPress={() => {
                                  Haptics.selectionAsync();
                                  setTargetMode('finish');
                                }}
                                className={`flex-1 p-2.5 rounded-xl border flex-row items-center justify-center ${
                                  targetMode === 'finish'
                                    ? 'bg-theme-accent/15 border-theme-accent'
                                    : 'bg-theme-card border-theme-border/50'
                                }`}
                              >
                                <Ionicons
                                  name="checkmark-circle-outline"
                                  size={14}
                                  color={targetMode === 'finish' ? theme.tint : theme.textSecondary}
                                />
                                <Text
                                  className={`text-xs font-bold ml-1.5 ${
                                    targetMode === 'finish' ? 'text-theme-accent' : 'text-theme-muted'
                                  }`}
                                >
                                  {t('onboarding.finishRace')}
                                </Text>
                              </Pressable>

                              <Pressable
                                disabled={isStreamingMessage}
                                onPress={() => {
                                  Haptics.selectionAsync();
                                  setTargetMode('time');
                                }}
                                className={`flex-1 p-2.5 rounded-xl border flex-row items-center justify-center ${
                                  targetMode === 'time'
                                    ? 'bg-theme-accent/15 border-theme-accent'
                                    : 'bg-theme-card border-theme-border/50'
                                }`}
                              >
                                <Ionicons
                                  name="time-outline"
                                  size={14}
                                  color={targetMode === 'time' ? theme.tint : theme.textSecondary}
                                />
                                <Text
                                  className={`text-xs font-bold ml-1.5 ${
                                    targetMode === 'time' ? 'text-theme-accent' : 'text-theme-muted'
                                  }`}
                                >
                                  {t('onboarding.timeGoal')}
                                </Text>
                              </Pressable>
                            </View>
                          </View>

                          {/* If Time Goal Selected */}
                          {targetMode === 'time' && (
                            <View className="gap-1">
                              <Text className="text-xs font-bold text-theme-muted">
                                {t('onboarding.targetTimeLabel')}
                              </Text>
                              <TextInput
                                editable={!isStreamingMessage}
                                value={targetValue}
                                onChangeText={setTargetValue}
                                placeholder={t('onboarding.targetTimePlaceholder')}
                                placeholderTextColor={theme.textSecondary}
                                className="p-2.5 bg-theme-card border border-theme-border rounded-control text-theme-text text-xs font-bold"
                              />
                            </View>
                          )}
                        </>
                      ) : (
                        <>
                          {/* Physiological Goal Title */}
                          <View className="gap-1">
                            <Text className="text-xs font-bold text-theme-muted">
                              {t('onboarding.physiologicalGoalTitleLabel')}
                            </Text>
                            <TextInput
                              editable={!isStreamingMessage}
                              value={raceName}
                              onChangeText={handleRaceNameChange}
                              placeholder={t('onboarding.physiologicalGoalTitlePlaceholder')}
                              placeholderTextColor={theme.textSecondary}
                              className="p-2.5 bg-theme-card border border-theme-border rounded-control text-theme-text text-xs font-bold"
                            />
                          </View>

                          {/* Target Date */}
                          <View className="gap-1">
                            <Text className="text-xs font-bold text-theme-muted">
                              {t('onboarding.targetDateLabel')}
                            </Text>
                            <Pressable
                              disabled={isStreamingMessage}
                              onPress={openDatePickerModal}
                              className="w-full p-2.5 bg-theme-card border border-theme-border rounded-control flex-row items-center justify-between"
                            >
                              <Text
                                className={
                                  raceDate
                                    ? 'text-theme-text text-xs font-bold'
                                    : 'text-theme-muted text-xs font-bold'
                                }
                              >
                                {formatDateDisplay(raceDate)}
                              </Text>
                              <Ionicons name="calendar-outline" size={15} color={theme.tint} />
                            </Pressable>
                          </View>

                          {/* Goal Weight (kg) */}
                          <View className="gap-1">
                            <Text className="text-xs font-bold text-theme-muted">
                              {t('onboarding.targetWeightLabel')}
                            </Text>
                            <TextInput
                              editable={!isStreamingMessage}
                              value={targetWeight}
                              onChangeText={setTargetWeight}
                              placeholder={t('onboarding.targetWeightPlaceholder')}
                              placeholderTextColor={theme.textSecondary}
                              keyboardType="numeric"
                              className="p-2.5 bg-theme-card border border-theme-border rounded-control text-theme-text text-xs font-bold"
                            />
                          </View>
                        </>
                      )}
                    </View>

                    <Pressable
                      disabled={isCompleted || isStreamingMessage || isSubmitting}
                      onPress={handleConfirmGoal}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: isCompleted }}
                      style={isCompleted ? { opacity: 0.5 } : undefined}
                      className="w-full py-3.5 bg-theme-accent-strong rounded-xl items-center justify-center"
                    >
                      {isSubmitting && !isCompleted ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text className="text-white font-bold text-sm">
                          {t('onboarding.availabilityNextBtn')}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                );
              }

              if (node.type === 'card_current_training') {
                return (
                  <OnboardingCurrentTrainingCard
                    key={node.id}
                    unit={trainingUnit}
                    disabled={isStreamingMessage || isSubmitting}
                    loading={isSubmitting}
                    completed={!!node.data?.completed}
                    onBuild={handleBuildPlan}
                  />
                );
              }

              if (node.type === 'card_plan') {
                if (!overview) return null;
                return (
                  <OnboardingPlanCard
                    key={node.id}
                    overview={overview}
                    availability={availability}
                    goalLabel={goalLabel()}
                    formatDate={formatDateDisplay}
                    canChange={canChangePlan}
                    disabled={isStreamingMessage || isSubmitting}
                    completed={!!node.data?.completed}
                    onChange={handleChangeAnswer}
                    onStart={handleStartPlan}
                  />
                );
              }

              if (node.type === 'card_notifications') {
                return (
                  <View
                    key={node.id}
                    className="bg-theme-card border border-theme-border rounded-card p-4 mb-5 gap-3 shadow-sm"
                    style={{ borderColor: accentAlpha(0.5) }}
                  >
                    <TodayActionButton
                      label={t('onboarding.notificationsYes')}
                      icon="notifications-outline"
                      loading={isSubmitting}
                      onPress={() => handleNotificationsAnswer(true)}
                    />
                    <Pressable
                      disabled={isSubmitting}
                      onPress={() => handleNotificationsAnswer(false)}
                      accessibilityRole="button"
                      className="py-2 items-center"
                    >
                      <Text className="text-theme-muted font-bold text-sm">{t('onboarding.notificationsLater')}</Text>
                    </Pressable>
                  </View>
                );
              }

              return null;
            })}
          </ScrollView>
        </Reanimated.View>
      </SafeAreaView>

      {/* Floating clone of the coach avatar used purely for the hero -> chat handoff animation.
          Deliberately rendered OUTSIDE the SafeAreaView, in this padding-free wrapper, so its
          absolute top/left line up 1:1 with the raw measureInWindow() coordinates below —
          no need to reason about how RN treats a positioned ancestor's own padding. */}
      <Reanimated.View
        pointerEvents="none"
        style={[{ position: 'absolute', overflow: 'hidden' }, avatarOverlayStyle]}
      >
        <Image
          source={getCoachAvatarSource(coachTone)}
          style={{ width: '100%', height: '100%' }}
        />
      </Reanimated.View>
    </View>
  );
}
