import { useTheme } from '@/hooks/use-theme';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router/react-navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { track, trackOnce } from '../../services/analytics';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Keyboard,
  Linking,
  Modal,
  Platform,
  Image as RNImage,
  TextInput as RNTextInput,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';
import { useKeyboardMotionContext } from '../../context/KeyboardMotionContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatWorkoutSheet } from '../../components/chat/ChatWorkoutSheet';
import { ChatFuelingSheet } from '../../components/chat/ChatFuelingSheet';
import { InvitePartnerModal } from '../../components/dashboard/InvitePartnerModal';
import { canEditWorkouts } from '../../utils/permissions';
import type { PlannedWorkout } from '../../types/plan';
import type { WorkoutItem } from '../../types/dashboard';

const getImageManipulator = () => {
  try {
    return require('expo-image-manipulator');
  } catch (e) {
    return null;
  }
};

import { ConnectionRequestCard } from '../../components/chat/ConnectionRequestCard';
import { EventInviteCard } from '../../components/chat/EventInviteCard';
import { MarkdownText, hasRenderableText } from '../../components/chat/MarkdownText';
import { ProposalCard } from '../../components/chat/ProposalCard';
import { QuotedReplyBubble, ReplyComposerBar, formatReplyPreviewText } from '../../components/chat/ReplyPreview';
import { SwipeableMessageRow } from '../../components/chat/SwipeableMessageRow';
import { WorkoutPill } from '../../components/chat/WorkoutPill';
import { WorkoutDebriefCard } from '../../components/chat/WorkoutDebriefCard';
import { CoachChatSkeleton } from '../../components/skeletons/CoachChatSkeleton';
import { useCoachChat, sortMessagesChronological } from '../../context/CoachChatStore';
import { useGamification } from '../../context/GamificationStore';
import { useLanguage } from '../../context/LanguageContext';
import { getLocaleTag } from '../../locales/i18n';
import { usePhysique } from '../../context/PhysiqueStore';
import { usePlan } from '../../context/PlanStore';
import { PAYWALL_RESULT } from 'react-native-purchases-ui';
import { useSubscription } from '../../context/SubscriptionStore';
import { useTabBar } from '../../context/TabBarContext';
import { useUser } from '../../context/UserStore';
import { AiConsentCard } from '../../components/chat/AiConsentCard';
import { AppUpdateCard } from '../../components/chat/AppUpdateCard';
import { AiOffNotice } from '../../components/ui/AiOffNotice';
import { getAuthToken } from '../../services/apiClient';
import { tokenStorage } from '../../services/storage';
import { chatApi } from '../../services/apiServices';
import { audioRecordingService } from '../../services/audioRecordingService';

// Voice notes (record, then transcribe on the server) are off: the keyboard's own dictation is
// better. The recording code stays for a real voice conversation with the coach later.
const VOICE_NOTES_ENABLED = false;
import { confirmFeedback, looksLikeFeedback, submitFeedback } from '../../utils/feedback';
import { isSelfHarmCrisisMessage } from '../../utils/crisisDetection';
import { getCrisisHelpline, HELPLINE_DIRECTORY_URL, phoneTimeZone, telUrl } from '../../utils/crisisHelplines';
import { ChatMessage, ProposedWorkoutItem, ReplyReference } from '../../types/chat';
import { getCoachAvatarSource, getCoachDisplayName, resolveChatImageUrl } from '../../utils/avatarUtils';
import { canAccessQuests, hasSubscriptionTier } from '../../utils/permissions';
import { shareChatImage } from '../../utils/shareImage';

import { DeviceSyncBanner } from '../../components/dashboard/DeviceSyncBanner';
import { BottomSheetModal } from '../../components/ui/BottomSheetModal';
import { Chip } from '../../components/ui/Chip';
import { RookaPoints } from '../../components/ui/RookaPoints';
import { SportMedallion } from '../../components/ui/SportMedallion';
import { calculateWorkoutDurationMinutes } from '../../utils/format';

interface ChatSection {
  title: string;
  dateKey: string;
  data: ChatMessage[];
}

function formatDateHeader(dateObj: Date, t?: any, locale?: string): string {
  if (!dateObj || isNaN(dateObj.getTime())) return '';
  const now = new Date();
  const dDate = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  const nDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((nDate.getTime() - dDate.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return t ? t('common.today', 'Today') : 'Today';
  if (diffDays === 1) return t ? t('common.yesterday', 'Yesterday') : 'Yesterday';
  if (diffDays > 1 && diffDays < 7) {
    return dateObj.toLocaleDateString(locale || [], { weekday: 'long' });
  }
  if (dateObj.getFullYear() === now.getFullYear()) {
    return dateObj.toLocaleDateString(locale || [], { weekday: 'short', day: 'numeric', month: 'short' });
  }
  return dateObj.toLocaleDateString(locale || [], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

type ChatListItem =
  | { type: 'message'; data: ChatMessage; isFirstInRun: boolean; isLastInRun: boolean }
  | { type: 'date'; title: string; id: string }
  | { type: 'thinking'; id: string };

function flattenMessagesChronological(messagesList: ChatMessage[], t?: any, locale?: string): ChatListItem[] {
  const items: ChatListItem[] = [];
  let currentDateKey = '';

  const TIME_GAP_MS = 20 * 60 * 1000; // 20 minutes

  for (let i = 0; i < messagesList.length; i++) {
    const msg = messagesList[i];
    const prevMsg = i > 0 ? messagesList[i - 1] : null;
    const nextMsg = i < messagesList.length - 1 ? messagesList[i + 1] : null;

    const d = new Date(msg.timestamp || Date.now());
    const dateKey = isNaN(d.getTime()) ? 'today' : `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

    if (dateKey !== currentDateKey) {
      currentDateKey = dateKey;
      items.push({ type: 'date', title: isNaN(d.getTime()) ? (t ? t('common.today', 'Today') : 'Today') : formatDateHeader(d, t, locale), id: `date-${dateKey}` });
    }

    let isFirstInRun = true;
    if (prevMsg && prevMsg.role === msg.role) {
      const prevDate = new Date(prevMsg.timestamp || Date.now());
      const diffPrev = Math.abs(d.getTime() - prevDate.getTime());
      if (diffPrev < TIME_GAP_MS) {
        isFirstInRun = false;
      }
    }

    let isLastInRun = true;
    if (nextMsg && nextMsg.role === msg.role) {
      const nextDate = new Date(nextMsg.timestamp || Date.now());
      const diffNext = Math.abs(nextDate.getTime() - d.getTime());
      if (diffNext < TIME_GAP_MS) {
        isLastInRun = false;
      }
    }

    items.push({ type: 'message', data: msg, isFirstInRun, isLastInRun });
  }

  return items;
}

const MessageRow = React.memo(({
  item,
  isFirstInRun,
  isLastInRun,
  user,
  coachTone,
  authToken,
  onAccept,
  onReject,
  onAcceptInvite,
  onDeclineInvite,
  onAcceptConnection,
  onDeclineConnection,
  onExpandImage,
  onSelectWorkout,
  onResend,
  onReply,
  onPressQuotedReply,
  canReply = true,
}: {
  item: ChatMessage;
  isFirstInRun: boolean;
  isLastInRun: boolean;
  user?: any;
  coachTone?: string;
  authToken?: string | null;
  onAccept: any;
  onReject: any;
  onAcceptInvite: any;
  onDeclineInvite: any;
  onAcceptConnection?: (friendId: number | string) => Promise<void> | void;
  onDeclineConnection?: (friendId: number | string) => Promise<void> | void;
  onExpandImage: (source: any) => void;
  onSelectWorkout?: (workout: ProposedWorkoutItem) => void;
  onResend: (id: string | number) => void;
  onReply?: (msg: ChatMessage) => void;
  onPressQuotedReply?: (targetId: string | number) => void;
  canReply?: boolean;
}) => {
  const createdWorkouts = useMemo(() => {
    if (item.payload_json?.type === 'created_workout' && Array.isArray((item.payload_json as any).workouts)) {
      return (item.payload_json as any).workouts as ProposedWorkoutItem[];
    }
    if (item.proposedPlan && item.proposedPlan.length > 0) {
      return item.proposedPlan;
    }
    return null;
  }, [item.payload_json, item.proposedPlan]);

  const hasText = hasRenderableText(item.content);
  const hasImages = !!item.images?.length;
  const hasProposal = !!item.proposedPlan?.length || (createdWorkouts && createdWorkouts.length > 0);
  const hasPayloadCard = !!item.payload_json;
  if (!hasText && !hasImages && !hasProposal && !hasPayloadCard) return null;

  const isUser = item.role === 'user';
  const avatarSrc = getCoachAvatarSource(coachTone, item.mood, user);
  const coachName = getCoachDisplayName(user);
  const router = useRouter();
  const { t } = useLanguage();
  const replyPayload = item.payload_json?.type === 'reply' ? item.payload_json.replyTo : null;
  const nonReplyableCard =
    item.payload_json?.type === 'ai_consent' ||
    item.payload_json?.type === 'app_update' ||
    item.payload_json?.type === 'event_invite' ||
    (item.payload_json as any)?.type === 'connection_request' ||
    (item.payload_json as any)?.type === 'connection_accepted';
  const swipeEnabled = canReply && !nonReplyableCard && (hasText || hasImages) && !!onReply;
  const handleSwipeReply = useCallback(() => {
    onReply?.(item);
  }, [onReply, item]);

  const isUpgradePrompt = useMemo(() => {
    if (isUser || !item.content) return false;
    const lower = item.content.toLowerCase();
    return (
      lower.includes('run out of tokens') ||
      lower.includes('run out of coach messages') ||
      lower.includes('upgrade page') ||
      lower.includes('subtab=account')
    );
  }, [isUser, item.content]);
  const { presentPaywall } = useSubscription();

  return (
    <SwipeableMessageRow isUser={isUser} enabled={swipeEnabled} onReply={handleSwipeReply}>
    <View className={`max-w-[85%] ${isUser ? 'self-end' : 'self-start'} ${isLastInRun ? 'mb-4' : 'mb-1'}`}>
      {!isUser && isFirstInRun && (
        <View className="flex-row items-center mb-1.5 ml-1">
          <TouchableOpacity activeOpacity={0.8} onPress={() => onExpandImage(avatarSrc)}>
            <RNImage
              source={avatarSrc}
              style={{ width: 24, height: 24, borderRadius: 12, marginRight: 8 }}
              resizeMode="cover"
            />
          </TouchableOpacity>
          <Text className="text-theme-accent-text font-bold text-xs mr-2 font-rajdhani">{coachName}</Text>
        </View>
      )}

      <View
        className={`px-4 py-3 rounded-2xl ${
          isUser
            ? 'bg-theme-accent-strong rounded-br-[6px]'
            : 'bg-theme-card border border-theme-border rounded-bl-[6px]'
        }`}
      >
        {replyPayload ? (
          <QuotedReplyBubble
            replyTo={replyPayload}
            isUserBubble={isUser}
            coachName={coachName}
            onPress={
              replyPayload.id !== undefined && onPressQuotedReply
                ? () => onPressQuotedReply(replyPayload.id!)
                : undefined
            }
          />
        ) : null}

        {item.images && item.images.length > 0 ? (
          <View className="mb-2 flex-row flex-wrap gap-2">
            {item.images.map((imgUri, imgIdx) => {
              const resolvedUri = resolveChatImageUrl(imgUri, authToken);
              return (
                <TouchableOpacity
                  key={`msg-img-${imgIdx}`}
                  activeOpacity={0.85}
                  onPress={() => onExpandImage(resolvedUri)}
                >
                  <Image
                    source={{
                      uri: resolvedUri,
                      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
                    }}
                    style={{ width: 140, height: 140, borderRadius: 10 }}
                    contentFit="cover"
                  />
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        <MarkdownText content={item.content} isUser={isUser} onImagePress={onExpandImage} />
        {isUpgradePrompt && (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={async () => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              const res = await presentPaywall('out_of_messages');
              if (res === PAYWALL_RESULT.NOT_PRESENTED || res === PAYWALL_RESULT.ERROR) {
                router.navigate({
                  pathname: '/(tabs)/profile',
                  params: { subtab: 'profile' },
                });
              }
            }}
            className="mt-3 py-2 px-3.5 bg-theme-accent-strong rounded-button flex-row items-center justify-center self-start"
          >
            <Ionicons name="sparkles" size={14} color="#FFFFFF" style={{ marginRight: 6 }} />
            <Text className="text-white text-xs font-bold font-rajdhani">
              {t('profile.upgradeToRookaPlus', 'Upgrade to rooka+')}
            </Text>
            <Ionicons name="chevron-forward" size={13} color="#FFFFFF" style={{ marginLeft: 4 }} />
          </TouchableOpacity>
        )}

        {item.payload_json?.type === 'ai_consent' ? (
          <AiConsentCard />
        ) : item.payload_json?.type === 'app_update' ? (
          <AppUpdateCard payload={item.payload_json} />
        ) : item.payload_json?.type === 'event_invite' ? (
          <EventInviteCard
            payload={item.payload_json}
            onAccept={onAcceptInvite}
            onDecline={onDeclineInvite}
          />
                ) : (item.payload_json as any)?.type === 'connection_request' || (item.payload_json as any)?.type === 'connection_accepted' ? (
          <ConnectionRequestCard
            payload={item.payload_json as any}
            onAccept={onAcceptConnection}
            onDecline={onDeclineConnection}
          />
        ) : (item.payload_json as any)?.type === 'workout_debrief' ? (
          <WorkoutDebriefCard
            debrief={item.payload_json as any}
          />
        ) : null}

        {createdWorkouts && createdWorkouts.length > 0 ? (
          <View className="mt-1">
            {createdWorkouts.map((w, wIdx) => (
              <WorkoutPill
                key={`workout-pill-${wIdx}`}
                workout={w}
                onPress={() => onSelectWorkout?.(w)}
              />
            ))}
          </View>
        ) : item.proposedPlan && item.proposedPlan.length > 0 ? (
          <ProposalCard
            plan={item.proposedPlan}
            status={item.proposalStatus}
            onAccept={() => {
              track('proposal_answered', { answer: 'accept' });
              onAccept(item.id, item.proposedPlan!);
            }}
            onReject={() => {
              track('proposal_answered', { answer: 'reject' });
              onReject(item.id);
            }}
          />
        ) : null}
      </View>

      {isLastInRun && !item.isError && (
        <Text className={`text-[11px] mt-1 mr-1 text-theme-muted ${isUser ? 'self-end' : 'self-start ml-1'}`}>
          {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </Text>
      )}

      {isUser && item.isError && (
        <TouchableOpacity activeOpacity={0.8} onPress={() => onResend(item.id)} className="mt-1 flex-row items-center self-end mr-1">
          <Ionicons name="reload-circle" size={14} color="#EF4444" />
          <Text className="text-semantic-error text-xs ml-1 font-medium">{t('coach.failedToSend', 'Failed to send. Tap to retry.')}</Text>
        </TouchableOpacity>
      )}
    </View>
    </SwipeableMessageRow>
  );
});

export default function CoachScreen() {
  const theme = useTheme();
  const { t, language } = useLanguage();
  const {
    messages,
    refreshMessages,
    sendMessage,
    resendMessage,
    sending,
    loading,
    acceptProposal,
    rejectProposal,
    acceptInvite,
    declineInvite,
    acceptConnection,
    declineConnection,
    tokenUsage,
    error,
    markAsRead,
    setChatActive,
  } = useCoachChat();
  const { user } = useUser();
  const aiEnabled = user?.aiConsent === true;
  const { presentPaywall, isSubscribed } = useSubscription();
  const { plan } = usePlan();
  const { nutrition, clearLoggedNutrition } = usePhysique();
  const insets = useSafeAreaInsets();
  const { tabBarOccupied, notifyScrollEnd } = useTabBar();
  // The screen reaches the bottom of the display, so the keyboard's full height is the
  // room to leave. Same value that hides the tab bar, so the two can't disagree.
  const { height: keyboardHeight } = useKeyboardMotionContext();
  const keyboardRoomStyle = useAnimatedStyle(() => ({ paddingBottom: keyboardHeight.value }));
  const router = useRouter();
  const { quests, generateQuest: generateNewQuest, swapQuest: swapActiveQuest } = useGamification();

  const [isWorkoutModalOpen, setIsWorkoutModalOpen] = useState(false);
  const [selectedPillWorkout, setSelectedPillWorkout] = useState<ProposedWorkoutItem | null>(null);
  const [inviteWorkout, setInviteWorkout] = useState<WorkoutItem | null>(null);
  // What a button in the workout or fueling sheet does once that sheet has closed: iOS shows
  // no other sheet or tab's editor while one is still closing.
  const afterSheetRef = useRef<(() => void) | null>(null);
  const runAfterSheet = useCallback(() => {
    const next = afterSheetRef.current;
    afterSheetRef.current = null;
    next?.();
  }, []);
  const [authToken, setAuthTokenState] = useState<string | null>(getAuthToken());
  const [isNutritionModalOpen, setIsNutritionModalOpen] = useState(false);
  const [isQuestModalOpen, setIsQuestModalOpen] = useState(false);
  const [questLoading, setQuestLoading] = useState(false);

  useEffect(() => {
    if (!authToken) {
      tokenStorage.getToken().then((t) => {
        if (t) setAuthTokenState(t);
      });
    }
  }, [authToken]);

  const [inputText, setInputText] = useState('');
  // A question another screen prepared ("Can you add a workout on Saturday?"): it goes in the
  // message box, not sent, and never over something the athlete was already typing.
  const { draft } = useLocalSearchParams<{ draft?: string }>();
  useEffect(() => {
    if (!draft) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- runs once per question: the param is cleared below
    setInputText((prev) => (prev.trim() ? prev : draft));
    router.setParams({ draft: undefined });
  }, [draft, router]);
  // When a message was just sent. iOS can commit an autocorrection a moment after
  // the box is cleared, which put the sent text back into it.
  const sentAtRef = useRef(0);
  const feedbackBusyRef = useRef(false);
  // iOS doesn't shrink a multiline input after it is emptied, and reports no size when
  // the height is set by hand. So an invisible copy of the text, with the same width
  // and font, is measured instead, and its height becomes the input's height.
  const INPUT_MIN_HEIGHT = 30;
  const INPUT_MAX_HEIGHT = 110;
  const [inputHeight, setInputHeight] = useState(INPUT_MIN_HEIGHT);
  const [selectedImages, setSelectedImages] = useState<string[]>([]);
  const [pendingImageCount, setPendingImageCount] = useState(0);
  const [replyingTo, setReplyingTo] = useState<ReplyReference | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordDurationMs, setRecordDurationMs] = useState(0);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setIsKeyboardVisible(true)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setIsKeyboardVisible(false)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const BOTTOM_THRESHOLD = 80;

  const [previewImage, setPreviewImage] = useState<string | number | null>(null);
  const [sharingImage, setSharingImage] = useState(false);
  const sharePreviewImage = async () => {
    if (typeof previewImage !== 'string' || sharingImage) return;
    setSharingImage(true);
    try {
      await shareChatImage(previewImage);
    } catch (e) {
      Alert.alert(t('chatCards.shareImageFailed'));
    } finally {
      setSharingImage(false);
    }
  };
  const [showScrollDownBtn, setShowScrollDownBtn] = useState(false);

  const [floatingDate, setFloatingDate] = useState<string>('');
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flatListRef = useRef<FlatList>(null);
  const inputRef = useRef<RNTextInput>(null);

  const isPinnedToBottom = useRef(true);

  // 1. DATA: reverse the flattened array with thinking indicator at bottom if sending
  const flatItems = useMemo(() => {
    const sorted = sortMessagesChronological(messages);
    const items = flattenMessagesChronological(sorted, t, language).slice().reverse();
    if (sending) {
      return [{ type: 'thinking' as const, id: 'pending-thinking' }, ...items];
    }
    return items;
  }, [messages, sending, t, language]);

  // 2. SCROLL TO BOTTOM: offset 0 is newest message
  const scrollToBottom = useCallback((animated = true) => {
    flatListRef.current?.scrollToOffset({ offset: 0, animated });
  }, []);

  const showFloatingDate = useCallback(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 40,
      useNativeDriver: true,
    }).start();

    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    fadeTimer.current = setTimeout(() => {
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 350,
        useNativeDriver: true,
      }).start();
    }, 1000);
  }, [fadeAnim]);

  // 3. SCROLL HANDLER
  const handleScroll = useCallback((event: any) => {
    const y = event.nativeEvent.contentOffset.y;
    const atBottom = y <= BOTTOM_THRESHOLD;
    isPinnedToBottom.current = atBottom;
    setShowScrollDownBtn((prev) => (prev === !atBottom ? prev : !atBottom));
    showFloatingDate();
  }, [showFloatingDate]);

  /**
   * Chat deliberately does NOT hide the tab bar on scroll, unlike the other
   * tabs. There the bar sits over content worth reading; here the composer is
   * pinned above it either way, so sliding the bar away uncovers nothing and
   * just adds motion to the one screen you scroll most. The bar already gets
   * out of the way on this screen when it matters -- the keyboard drives it
   * via KeyboardMotionContext, independently of the scroll path.
   */
  const handleScrollBeginDrag = useCallback(() => {
    showFloatingDate();
  }, [showFloatingDate]);

  // 4. FOCUS
  useFocusEffect(
    useCallback(() => {
      isPinnedToBottom.current = true;
      setShowScrollDownBtn(false);
      scrollToBottom(false);
      setChatActive(true);
      markAsRead();
      // After the tab slide (the cached messages are already on screen).
      const refreshTimer = setTimeout(refreshMessages, 400);
      // Chat never hides the bar itself, so make sure it is up on arrival:
      // swiping here mid-momentum from a tab that DID hide it would otherwise
      // leave it stranded off-screen with nothing to bring it back.
      notifyScrollEnd?.();

      return () => {
        clearTimeout(refreshTimer);
        setChatActive(false);
        markAsRead();
      };
    }, [scrollToBottom, markAsRead, notifyScrollEnd, refreshMessages, setChatActive])
  );

  // 5. NEW MESSAGE WHILE PINNED
  const lastItemKey = flatItems[0]
    ? (flatItems[0].type === 'message' ? flatItems[0].data.id : flatItems[0].id)
    : null;

  useEffect(() => {
    if (lastItemKey && isPinnedToBottom.current) {
      scrollToBottom(true);
    }
  }, [lastItemKey, scrollToBottom]);

  // 6. CONTENT PADDING — top and bottom swap for scaleY(-1)
  const listContentStyle = useMemo(
    () => ({
      paddingHorizontal: 16,
      paddingTop: 4,      // renders at visual bottom in inverted list
      paddingBottom: 16,  // renders at visual top in inverted list
    }),
    []
  );

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 10,
  });

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: any[] }) => {
    if (!viewableItems || viewableItems.length === 0) return;
    // In an inverted list, highest index is at the visual top of the viewport
    let topItem = viewableItems[0];
    for (let i = 1; i < viewableItems.length; i++) {
      if ((viewableItems[i].index ?? 0) > (topItem.index ?? 0)) {
        topItem = viewableItems[i];
      }
    }

    if (topItem && topItem.item) {
      const it = topItem.item as ChatListItem;
      if (it.type === 'date') {
        setFloatingDate(it.title);
      } else if (it.type === 'message' && it.data.timestamp) {
        const d = new Date(it.data.timestamp);
        if (!isNaN(d.getTime())) {
          setFloatingDate(formatDateHeader(d, t, language));
        }
      }
    }
  });

  const keyExtractor = useCallback((item: any, index: number) => {
    if (item.type === 'thinking') return 'pending-thinking';
    if (item.type === 'date') return item.id;
    const m = item.data;
    return `msg-${m.clientId ?? m.id ?? m.tempId ?? `pending-${index}`}`;
  }, []);

  const dailyUsage = tokenUsage?.daily_token_usage || 0;
  const dailyLimit = tokenUsage?.daily_token_limit || (hasSubscriptionTier(user?.subscription_tier) ? 50000 : 5000);
  const remainingTokens = Math.max(0, dailyLimit - dailyUsage);
  const remainingPercent = Math.round((remainingTokens / dailyLimit) * 100);
  const showTokenWarning = remainingPercent <= 10;
  const isOutOfTokens = remainingTokens <= 0;
  // Set when the text in the field came from a voice note, for the usage statistics.
  const dictatedRef = useRef(false);
  useEffect(() => {
    if (isOutOfTokens) trackOnce('out_of_messages', 'out_of_messages_shown');
  }, [isOutOfTokens]);

  const todayWorkouts = useMemo(() => {
    if (!plan || !Array.isArray(plan)) return [];
    const todayStr = new Date().toISOString().split('T')[0];
    return plan.filter((w) => w.date === todayStr || w.day === 'TODAY');
  }, [plan]);

  /** `onPicked` runs as soon as photos are chosen, before they are resized. */
  const handlePickImage = async (onPicked?: () => void) => {
    try {
      if (!ImagePicker || typeof ImagePicker.launchImageLibraryAsync !== 'function') {
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions ? ImagePicker.MediaTypeOptions.Images : ('images' as any),
        allowsEditing: false,
        allowsMultipleSelection: true,
        orderedSelection: true,
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const validAssets = result.assets.filter((a) => !!a.uri);
        if (validAssets.length === 0) return;
        onPicked?.();

        // Show skeleton loading tiles right away while images are resized and base64-encoded.
        setPendingImageCount((prev) => prev + validAssets.length);
        const ImageManipulator = getImageManipulator();

        for (const asset of validAssets) {
          let finalUri = asset.uri;
          try {
            if (ImageManipulator && typeof ImageManipulator.manipulateAsync === 'function') {
              try {
                const manipulated = await ImageManipulator.manipulateAsync(
                  asset.uri,
                  [{ resize: { width: 1600 } }],
                  { compress: 0.7, format: ImageManipulator.SaveFormat?.JPEG || 'jpeg', base64: true }
                );

                if (manipulated?.base64) {
                  finalUri = `data:image/jpeg;base64,${manipulated.base64}`;
                }
              } catch (manipErr) {
                console.warn('Image manipulation failed for asset, using uri:', manipErr);
              }
            }
            setSelectedImages((prev) => [...prev, finalUri]);
          } finally {
            setPendingImageCount((prev) => Math.max(0, prev - 1));
          }
        }
      }
    } catch (error) {
      console.error('Image processing error:', error);
    }
  };

  const handleRemoveImage = (index: number) => {
    setSelectedImages((prev) => prev.filter((_, i) => i !== index));
  };

  useEffect(() => {
    let pulseLoop: Animated.CompositeAnimation | null = null;
    if (isRecording) {
      pulseLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 0.3,
            duration: 600,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 600,
            useNativeDriver: true,
          }),
        ])
      );
      pulseLoop.start();
    } else {
      pulseAnim.setValue(1);
    }
    return () => {
      if (pulseLoop) pulseLoop.stop();
    };
  }, [isRecording, pulseAnim]);

  useEffect(() => {
    return () => {
      audioRecordingService.cancelRecording().catch(() => {});
    };
  }, []);

  const formatRecordDuration = (ms: number): string => {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
  };

  const handleStartRecording = async () => {
    try {
      const hasPerm = await audioRecordingService.requestPermission();
      if (!hasPerm) {
        Alert.alert(
          t('common.notice', 'Notice'),
          t('coachExtra.voicePermissionRequired', 'Microphone permission is required to record voice notes.')
        );
        return;
      }
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setRecordDurationMs(0);
      const started = await audioRecordingService.startRecording((ms) => {
        setRecordDurationMs(ms);
      });
      if (started) {
        setIsRecording(true);
      } else {
        Alert.alert(t('common.error', 'Error'), t('coachExtra.voiceFailed', 'Could not record audio. Please try again.'));
      }
    } catch (err) {
      console.error('Error starting recording:', err);
    }
  };

  const handleStopRecording = async () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setIsRecording(false);
      const result = await audioRecordingService.stopRecording();
      if (!result || !result.base64Audio) {
        return;
      }
      if (result.durationMs < 400) {
        return;
      }

      setIsTranscribing(true);
      try {
        const res = await chatApi.transcribeAudio(result.base64Audio, result.mimeType, language);
        const transcribedText = res?.text?.trim();
        if (transcribedText) {
          dictatedRef.current = true;
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setInputText((prev) => {
            if (!prev || !prev.trim()) return transcribedText;
            return `${prev.trim()} ${transcribedText}`;
          });
        } else {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          Alert.alert(
            t('common.notice', 'Notice'),
            t('coachExtra.voiceNoSpeech', 'No speech detected. Please speak closer to the mic.')
          );
        }
      } catch (apiErr: any) {
        console.error('Transcription API error:', apiErr);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert(
          t('common.error', 'Error'),
          apiErr?.message || t('coachExtra.voiceFailed', 'Could not transcribe audio. Please try again.')
        );
      } finally {
        setIsTranscribing(false);
      }
    } catch (err) {
      console.error('Error stopping recording:', err);
      setIsRecording(false);
      setIsTranscribing(false);
    }
  };

  const handleCancelRecording = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await audioRecordingService.cancelRecording();
    setIsRecording(false);
    setRecordDurationMs(0);
  };

  const checkSelfHarmCrisis = (text: string): boolean => {
    if (isSelfHarmCrisisMessage(text)) {
      const line = getCrisisHelpline(phoneTimeZone(), language);
      const open = (url: string) => () => {
        // No phone app (a tablet): the number is in the text as well
        Linking.openURL(url).catch(() => {});
      };
      Alert.alert(
        t('coachExtra.crisisTitle'),
        line ? t('coachExtra.crisisBody', { ...line }) : t('coachExtra.crisisBodyElsewhere'),
        [
          // Android shows three buttons at most
          ...(line
            ? [line.number, line.emergency].map((number) => ({
                text: t('coachExtra.crisisCall', { number }),
                onPress: open(telUrl(number)),
              }))
            : [{ text: t('coachExtra.crisisFindHelpline'), onPress: open(HELPLINE_DIRECTORY_URL) }]),
          { text: t('common.close'), style: 'cancel' as const },
        ]
      );
      return true;
    }
    return false;
  };

  const handleSend = async (textOverride?: string) => {
    const rawText = textOverride !== undefined ? textOverride : inputText;
    const textToSend = rawText.trim();
    if ((!textToSend && selectedImages.length === 0) || sending || pendingImageCount > 0 || feedbackBusyRef.current) return;

    if (textToSend && checkSelfHarmCrisis(textToSend)) {
      return;
    }

    const imagesToSend = [...selectedImages];
    const replyToSend = replyingTo;

    // Feedback for the rooka team skips the coach: ask first, then email it.
    // The draft stays in the field until it's sent, so a failure loses nothing.
    if (textToSend && looksLikeFeedback(textToSend)) {
      feedbackBusyRef.current = true;
      try {
        if (await confirmFeedback()) {
          Keyboard.dismiss();
          if (await submitFeedback(textToSend, imagesToSend.length > 0 ? imagesToSend : undefined)) {
            setInputText('');
            setInputHeight(INPUT_MIN_HEIGHT);
            setSelectedImages([]);
          }
          return;
        }
      } finally {
        feedbackBusyRef.current = false;
      }
    }

    sentAtRef.current = Date.now();
    setInputText('');
    setInputHeight(INPUT_MIN_HEIGHT);
    setSelectedImages([]);
    setReplyingTo(null);
    setIsRecording(false);

    track('coach_message_sent', {
      kind: imagesToSend.length > 0 ? 'photo' : dictatedRef.current ? 'voice' : 'text',
      ...(replyToSend ? { is_reply: true } : {}),
    });
    dictatedRef.current = false;
    sendMessage(textToSend, imagesToSend.length > 0 ? imagesToSend : undefined, replyToSend || undefined);

    isPinnedToBottom.current = true;
    scrollToBottom(true);
  };

  const lastCoachMessage = useMemo(
    () => [...messages].reverse().find((m) => m.role === 'coach' || m.role === 'assistant'),
    [messages]
  );
  const rawMood = (lastCoachMessage?.role === 'coach' && lastCoachMessage?.mood) ? lastCoachMessage.mood.toLowerCase() : 'default';
  const lastMood = ['hype', 'disappointed'].includes(rawMood) ? rawMood : 'default';
  const avatarSource = useMemo(() => {
    return getCoachAvatarSource(user?.coach_tone, lastMood, user);
  }, [user, lastMood]);

  const handleSelectWorkout = useCallback((w: ProposedWorkoutItem) => {
    setSelectedPillWorkout(w);
    setIsWorkoutModalOpen(true);
  }, []);

  const handleReplyToMessage = useCallback(
    (msg: ChatMessage) => {
      const cleaned = formatReplyPreviewText(msg.content);
      const fallback = msg.images && msg.images.length > 0 ? t('coach.photoAttachment', 'Photo') : '';
      const content = cleaned || fallback;
      if (!content) return;
      setReplyingTo({
        id: msg.id,
        role: msg.role === 'user' ? 'user' : 'coach',
        content,
      });
      setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
    },
    [t]
  );

  const handleScrollToMessage = useCallback(
    (targetId: string | number) => {
      const targetStr = String(targetId);
      const baseTarget = targetStr.split('-')[0];
      const index = flatItems.findIndex((entry) => {
        if (entry.type !== 'message') return false;
        const idStr = String(entry.data.id ?? '');
        return idStr === targetStr || (baseTarget && /^\d+$/.test(baseTarget) && idStr.split('-')[0] === baseTarget);
      });
      if (index === -1) return;
      Haptics.selectionAsync();
      try {
        flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      } catch (_) {
        // Fallback handled by onScrollToIndexFailed
      }
    },
    [flatItems]
  );

  const renderItem: any = useCallback(({ item }: { item: ChatListItem }) => {
    if (item.type === 'thinking') {
      return (
        <View className="mb-4 max-w-[85%] self-start">
          <View className="flex-row items-center mb-1.5 ml-1">
            <RNImage
              source={avatarSource}
              style={{ width: 24, height: 24, borderRadius: 12, marginRight: 8 }}
              resizeMode="cover"
            />
            <Text className="text-theme-accent-text font-bold text-xs mr-2 font-rajdhani">{getCoachDisplayName(user)}</Text>
          </View>
          <View className="px-4 py-3 flex-row items-center bg-theme-card border border-theme-border rounded-2xl rounded-bl-[6px]">
            <ActivityIndicator size="small" color={theme.tint} />
            <Text className="text-theme-muted text-xs font-semibold ml-2.5">
              {t('chat.thinking', { coach: getCoachDisplayName(user) })}
            </Text>
          </View>
        </View>
      );
    }
    if (item.type === 'date') {
      return (
        <View className="py-3 flex-row items-center justify-center px-4 pointer-events-none">
          <View className="flex-1 h-[1px] bg-theme-border/60" />
          <View className="bg-theme-card border border-theme-border px-3 py-1 rounded-full mx-3">
            <Text className="text-theme-muted text-[11px] font-bold tracking-wide uppercase">{item.title}</Text>
          </View>
          <View className="flex-1 h-[1px] bg-theme-border/60" />
        </View>
      );
    }
    return (
      <MessageRow
        item={item.data}
        isFirstInRun={item.isFirstInRun}
        isLastInRun={item.isLastInRun}
        user={user}
        coachTone={user?.coach_tone}
        authToken={authToken}
        onAccept={acceptProposal}
        onReject={rejectProposal}
        onAcceptInvite={acceptInvite}
        onDeclineInvite={declineInvite}
        onAcceptConnection={acceptConnection}
        onDeclineConnection={declineConnection}
        onExpandImage={(source) => setPreviewImage(source)}
        onSelectWorkout={handleSelectWorkout}
        onResend={resendMessage}
        onReply={handleReplyToMessage}
        onPressQuotedReply={handleScrollToMessage}
        canReply={aiEnabled && !isOutOfTokens}
      />
    );
  }, [user, avatarSource, t, authToken, handleSelectWorkout, acceptProposal, rejectProposal, acceptInvite, declineInvite, acceptConnection, declineConnection, resendMessage, handleReplyToMessage, handleScrollToMessage, aiEnabled, isOutOfTokens]);

  const primaryWorkout = todayWorkouts[0] || null;
  const primaryWorkoutDuration = useMemo(() => {
    return primaryWorkout ? calculateWorkoutDurationMinutes(primaryWorkout) : 0;
  }, [primaryWorkout]);
  const fueling = useMemo(
    () => ({
      target: { carbs: nutrition?.carbsTarget || 280, protein: nutrition?.proteinTarget || 200, fat: nutrition?.fatTarget || 80 },
      logged: { carbs: nutrition?.loggedCarbs || 0, protein: nutrition?.loggedProtein || 0, fat: nutrition?.loggedFat || 0 },
    }),
    [nutrition]
  );

  // The plan's row for the workout open in the sheet. A card in the chat carries only the date,
  // sport and title the coach sent; editing it or inviting someone needs the row's id.
  const selectedPlanWorkout = useMemo<PlannedWorkout | null>(() => {
    const w: any = selectedPillWorkout;
    if (!w || !Array.isArray(plan)) return null;
    if (w.id != null) {
      const byId = plan.find((p) => String(p.id) === String(w.id));
      if (byId) return byId;
    }
    return plan.find((p) => p.date === w.date && (p.description || p.title) === w.description) || null;
  }, [selectedPillWorkout, plan]);

  // The invite sheet takes a Planning workout; it shows the title, date and day.
  const toInviteItem = (p: PlannedWorkout): WorkoutItem => {
    const d = new Date(`${p.date}T12:00:00`);
    const locale = getLocaleTag(language);
    return {
      id: String(p.id),
      date: p.date,
      day: d.toLocaleDateString(locale, { weekday: 'short' }),
      dateStr: d.toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
      type: p.sport as WorkoutItem['type'],
      sport: p.sport,
      title: p.title || p.description,
      duration: '',
      rookaPoints: p.target_rooka || 0,
      isStructured: false,
      isCompleted: Boolean(p.isCompleted),
    };
  };

  const activeQuest = quests?.find((q) => q.status === 'active') || null;
  const questProgressPercent = activeQuest
    ? Math.min(100, Math.round(((activeQuest.progress || 0) / (activeQuest.target_value || 1)) * 100))
    : 0;

  const handleGenerateQuestInCoach = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setQuestLoading(true);
    try {
      if (activeQuest) {
        await swapActiveQuest(activeQuest.id);
      } else {
        await generateNewQuest();
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.error('Generate quest error in coach:', err);
    } finally {
      setQuestLoading(false);
    }
  };


  const now = new Date();
  const dateBadgeStr = now.toLocaleDateString(getLocaleTag(language), { weekday: 'short', month: 'short', day: 'numeric' });

  return (
    // Top spacing from the insets, like the other tabs: on Android a SafeAreaView sometimes had
    // none on its first open, which put the header under the clock.
    <View className="flex-1 dark:bg-theme-bg bg-neutral-50" style={{ paddingTop: insets.top }}>
      <Reanimated.View style={[{ flex: 1 }, keyboardRoomStyle]}>
        {/* Click-to-Expand Image Lightbox Modal */}
        <Modal
          visible={!!previewImage}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setPreviewImage(null)}
        >
          <TouchableOpacity
            activeOpacity={1}
            onPress={() => setPreviewImage(null)}
            className="flex-1 bg-black/95 items-center justify-center p-4 relative z-50"
          >
            <TouchableOpacity
              onPress={() => setPreviewImage(null)}
              className="absolute top-12 right-6 z-50 bg-white/20 p-2.5 rounded-full items-center justify-center"
            >
              <Ionicons name="close" size={24} color="white" />
            </TouchableOpacity>

            {previewImage ? (
              typeof previewImage === 'number' ? (
                <RNImage
                  source={previewImage}
                  style={{ width: '100%', height: '80%' }}
                  resizeMode="contain"
                />
              ) : typeof previewImage === 'object' && previewImage !== null && 'uri' in previewImage ? (
                <Image
                  source={previewImage}
                  style={{ width: '100%', height: '80%' }}
                  contentFit="contain"
                />
              ) : (
                <Image
                  source={{
                    uri: resolveChatImageUrl(previewImage as string, authToken),
                    headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
                  }}
                  style={{ width: '100%', height: '80%' }}
                  contentFit="contain"
                />
              )
            ) : null}

            {typeof previewImage === 'string' ? (
              <TouchableOpacity
                onPress={sharePreviewImage}
                disabled={sharingImage}
                accessibilityRole="button"
                accessibilityLabel={t('chatCards.shareImage')}
                className="absolute bottom-12 self-center z-50 bg-white/20 px-6 h-12 rounded-full flex-row items-center justify-center"
              >
                {sharingImage ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <Ionicons name={Platform.OS === 'ios' ? 'share-outline' : 'share-social-outline'} size={20} color="white" />
                )}
                <Text className="text-white font-jakarta-semibold text-base ml-2">{t('chatCards.shareImage')}</Text>
              </TouchableOpacity>
            ) : null}
          </TouchableOpacity>
        </Modal>

        {/* A workout card in the chat, or the workout button above it. Closing keeps the
            workout, so the sheet doesn't change while it slides away. */}
        <ChatWorkoutSheet
          visible={isWorkoutModalOpen}
          onClose={() => setIsWorkoutModalOpen(false)}
          onHidden={runAfterSheet}
          workout={selectedPillWorkout}
          planWorkout={selectedPlanWorkout}
          canEdit={canEditWorkouts(user?.subscription_tier, isSubscribed)}
          onEdit={(p) => {
            // The editor lives on the Planning page, which opens it for this parameter.
            afterSheetRef.current = () => router.navigate({ pathname: '/(tabs)', params: { editWorkout: String(p.id) } });
            setIsWorkoutModalOpen(false);
          }}
          onUpgrade={() => {
            setIsWorkoutModalOpen(false);
            presentPaywall('coach');
          }}
          onInvite={(p) => {
            afterSheetRef.current = () => setInviteWorkout(toInviteItem(p));
            setIsWorkoutModalOpen(false);
          }}
          onViewPlan={() => {
            setIsWorkoutModalOpen(false);
            // `/(tabs)/planning` was an alias route re-exporting the Planning
            // screen. The tab pager only carries the five declared screens, so
            // go to the real one.
            router.push('/(tabs)');
          }}
          onOpenZones={() => {
            afterSheetRef.current = () => router.navigate({ pathname: '/(tabs)/profile', params: { subtab: 'training' } });
            setIsWorkoutModalOpen(false);
          }}
        />
        <InvitePartnerModal visible={!!inviteWorkout} onClose={() => setInviteWorkout(null)} workout={inviteWorkout} />

        <ChatFuelingSheet
          visible={isNutritionModalOpen}
          onClose={() => setIsNutritionModalOpen(false)}
          onHidden={runAfterSheet}
          fueling={fueling}
          coachName={getCoachDisplayName(user)}
          onLogMeal={() => {
            // A meal is logged by sending the coach a photo of it (the camera is off in the app).
            // The picker opens over this sheet: opened while the sheet closes, iOS hangs it on the
            // closing sheet, out of sight, and no picker opens after it. Photos chosen, the sheet
            // closes, so they show in the message box; cancelled, the athlete is back on the sheet.
            handlePickImage(() => setIsNutritionModalOpen(false));
          }}
          onAskWhatToEat={() => {
            // Into the message box, not sent: the athlete can still add to it.
            setInputText(t('coach.whatToEatPrompt', 'What should I eat for the rest of today?'));
            afterSheetRef.current = () => inputRef.current?.focus();
            setIsNutritionModalOpen(false);
          }}
          onReset={async () => {
            try {
              await clearLoggedNutrition();
            } catch (e) {
              console.error('Failed to clear nutrition:', e);
            }
          }}
        />

        {/* Quest Detail Sheet Modal */}
        <BottomSheetModal
          visible={isQuestModalOpen}
          onClose={() => setIsQuestModalOpen(false)}
          showHandle
          header={
            <View className="flex-row items-center justify-between mb-4">
              <View className="flex-row items-center gap-3">
                <View className="w-12 h-12 rounded-2xl bg-theme-accent/15 items-center justify-center">
                  <Ionicons name="trophy" size={26} color={theme.tint} />
                </View>
                <View>
                  <Text className="text-lg font-extrabold text-theme-text">{t('coach.activeQuest', 'Active Quest')}</Text>
                  <Text className="text-xs text-theme-muted font-bold">{t('coach.expiresSundayMidnight', 'Expires Sunday midnight')}</Text>
                </View>
              </View>
              <Chip
                variant="points"
                size="md"
                label={Math.round(activeQuest?.reward_points || 0)}
              />
            </View>
          }
        >

          <View className="bg-theme-bg p-4 rounded-2xl border border-theme-border/60 mb-5">
            <Text className="text-sm font-bold text-theme-text leading-relaxed font-rajdhani">
              {activeQuest?.description || t('coachExtra.questFallback')}
            </Text>
          </View>

          <View className="mb-6">
            <View className="flex-row justify-between items-center mb-2">
              <Text className="text-xs font-bold text-theme-muted">
                {t('coach.progressCount', { current: Math.round(activeQuest?.progress || 0), target: Math.round(activeQuest?.target_value || 0) })}
              </Text>
              <Text className="text-sm font-mono font-bold text-theme-accent">
                {questProgressPercent}%
              </Text>
            </View>
            <View className="w-full h-3 bg-theme-bg rounded-full overflow-hidden">
              <View
                className="h-full bg-theme-accent rounded-full"
                style={{ width: `${questProgressPercent}%` }}
              />
            </View>
          </View>

          <View className="flex-row gap-3">
            <TouchableOpacity
              onPress={handleGenerateQuestInCoach}
              disabled={questLoading}
              className="flex-1 py-3.5 bg-theme-bg border border-theme-border rounded-xl flex-row items-center justify-center gap-2"
            >
              {questLoading ? (
                <ActivityIndicator size="small" color={theme.tint} />
              ) : (
                <>
                  <Ionicons name="refresh-outline" size={16} color={theme.textSecondary} />
                  <Text className="text-xs font-bold text-theme-muted">{t('coach.swapChallenge', 'Swap Challenge')}</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setIsQuestModalOpen(false)}
              className="flex-1 py-3.5 bg-theme-accent-strong rounded-xl items-center justify-center"
            >
              <Text className="text-xs font-extrabold text-white">{t('common.gotIt', 'Got it')}</Text>
            </TouchableOpacity>
          </View>
        </BottomSheetModal>

        {/* Header bar with Avatar, Status, and Date */}
        <View className="px-4 pt-2.5 pb-2.5 bg-theme-bg border-b border-theme-border/40 z-10 flex-row items-center justify-between">
          <View className="flex-row items-center flex-1 mr-2">
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setPreviewImage(avatarSource)}
              className="relative mr-3"
            >
              <RNImage
                source={avatarSource}
                style={{ width: 40, height: 40, borderRadius: 20 }}
                resizeMode="cover"
              />
              <View className="w-2.5 h-2.5 rounded-full bg-emerald-500 absolute bottom-0 right-0 border-2 border-theme-bg" />
            </TouchableOpacity>
            <View>
              <Text className="text-theme-text text-base font-bold font-rajdhani leading-tight">
                {getCoachDisplayName(user)}
              </Text>
            </View>
          </View>

          {/* Header Right: Date Link to Planning */}
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => {
              Haptics.selectionAsync();
              router.push('/(tabs)');
            }}
            className="flex-row items-center gap-1.5 py-1 px-2.5 rounded-full bg-theme-card border border-theme-border"
          >
            <Ionicons name="calendar-outline" size={13} color={theme.tint} />
            <Text className="text-xs font-semibold text-theme-text">{dateBadgeStr}</Text>
            <Ionicons name="chevron-forward" size={12} color={theme.textSecondary} />
          </TouchableOpacity>
        </View>

        {/* Docked Glanceable Telemetry Micro-Pill Strip. A plain row, not a scroller: the pills
            share it equally (flex 1), whatever their labels, and a long label is cut short. */}
        <View className="py-2 bg-theme-bg border-b border-theme-border/20">
          <View style={{ paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {/* 1. Workout Micro-Pill */}
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync();
                setSelectedPillWorkout(primaryWorkout);
                setIsWorkoutModalOpen(true);
              }}
              activeOpacity={0.75}
              style={{ flex: 1 }}
              className="h-9 bg-theme-card border border-theme-border px-3 rounded-full flex-row items-center justify-center gap-2"
            >
              <SportMedallion sport={primaryWorkout?.sport || 'Rest'} title={primaryWorkout?.description} size={20} />
              <Text className="text-xs font-bold text-theme-text" numberOfLines={1}>
                {primaryWorkout?.sport
                  ? `${(() => {
                      const upper = (primaryWorkout.sport || '').toUpperCase();
                      if (upper === 'RUN') return t('sports.run', 'Run');
                      if (upper === 'BIKE' || upper === 'CYCLING') return t('sports.bike', 'Bike');
                      if (upper === 'SWIM') return t('sports.swim', 'Swim');
                      if (upper === 'STRENGTH') return t('sports.strength', 'Strength');
                      if (upper === 'MOBILITY') return t('sports.mobility', 'Mobility');
                      if (upper === 'WALK') return t('sports.walk', 'Walk');
                      if (upper === 'REST') return t('common.restDay', 'Rest Day');
                      return primaryWorkout.sport;
                    })()}${
                      primaryWorkoutDuration && (primaryWorkout.sport || '').toUpperCase() !== 'REST'
                        ? `, ${primaryWorkoutDuration} min`
                        : ''
                    }`
                  : t('common.restDay', 'Rest Day')}
              </Text>
              {primaryWorkout?.target_rooka && primaryWorkout.sport?.toUpperCase() !== 'REST' ? (
                <RookaPoints value={Math.round(primaryWorkout.target_rooka)} />
              ) : null}
            </TouchableOpacity>

            {/* 2. Nutrition Micro-Pill */}
            {user?.subscription_tier !== 'free' && (
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync();
                  setIsNutritionModalOpen(true);
                }}
                activeOpacity={0.75}
                style={{ flex: 1 }}
                className="h-9 bg-theme-card border border-theme-border px-3 rounded-full flex-row items-center justify-center gap-2"
              >
                <Ionicons name="restaurant-outline" size={15} color="#F59E0B" />
                <Text className="text-xs font-bold text-theme-text" numberOfLines={1}>
                  {t('coach.nutrition', 'Nutrition')}
                </Text>
              </TouchableOpacity>
            )}

            {/* 3. Quest Micro-Pill */}
            {canAccessQuests(user?.subscription_tier) && (
              <TouchableOpacity
                onPress={() => {
                  Haptics.selectionAsync();
                  setIsQuestModalOpen(true);
                }}
                activeOpacity={0.75}
                style={{ flex: 1 }}
                className="h-9 bg-theme-card border border-theme-border px-3 rounded-full flex-row items-center justify-center gap-2"
              >
                <Ionicons name="trophy-outline" size={15} color="#FB923C" />
                <Text className="text-xs font-bold text-theme-text" numberOfLines={1}>
                  {t('coach.quest', 'Quest')}
                </Text>
                <Text className="text-xs font-mono font-bold text-theme-accent-text font-rajdhani">
                  {activeQuest ? `${Math.round(activeQuest.progress || 0)}/${Math.round(activeQuest.target_value || 0)}` : '0/0'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Low Token Budget Warning Banner */}
        {showTokenWarning ? (
          <View className="bg-theme-accent/15 px-4 py-2 border-b border-theme-accent/30 flex-row items-center justify-between">
            <View className="flex-row items-center flex-1 mr-2">
              <Ionicons name="warning-outline" size={16} color="#F59E0B" />
              <Text className="text-theme-accent text-xs font-semibold ml-2">
                {t('coach.dailyBudgetLow', { percent: remainingPercent })}
              </Text>
            </View>
            {!hasSubscriptionTier(user?.subscription_tier) ? (
              <TouchableOpacity
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  presentPaywall('coach');
                }}
                activeOpacity={0.8}
                className="bg-theme-accent-strong px-2.5 py-1 rounded-md"
              >
                <Text className="text-white font-bold text-xs">{t('coach.upgrade', 'UPGRADE')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {/* Contextual Device Sync Banner (prompt to connect a watch) */}
        <DeviceSyncBanner />

        {/* CHAT MESSAGES STREAM */}
        <View className="flex-1 relative">
          {/* Floating Date Pill (Telegram/WhatsApp style) */}
          {floatingDate ? (
            <Animated.View
              pointerEvents="none"
              style={{ opacity: fadeAnim }}
              className="absolute top-2 self-center z-40"
            >
              <View className="bg-theme-card border border-theme-border px-4 py-1.5 rounded-full">
                <Text className="text-theme-text text-xs font-extrabold tracking-wide">
                  {floatingDate}
                </Text>
              </View>
            </Animated.View>
          ) : null}

          {loading && messages.length === 0 ? (
            <CoachChatSkeleton />
          ) : (
            <FlatList
              ref={flatListRef}
              data={flatItems}
              keyExtractor={keyExtractor}
              renderItem={renderItem}
              inverted
              onScroll={handleScroll}
              scrollEventThrottle={32}
              onScrollBeginDrag={handleScrollBeginDrag}
              initialNumToRender={12}
              maxToRenderPerBatch={6}
              windowSize={5}
              removeClippedSubviews={Platform.OS === 'android'}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              contentContainerStyle={listContentStyle}
              className="flex-1"
              onViewableItemsChanged={onViewableItemsChanged.current}
              viewabilityConfig={viewabilityConfig.current}
              onScrollToIndexFailed={(info) => {
                flatListRef.current?.scrollToOffset({
                  offset: Math.max(0, info.averageItemLength * info.index),
                  animated: true,
                });
              }}
            />
          )}

          {/* Floating Scroll-Down-to-Bottom Button */}
          {showScrollDownBtn ? (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                Haptics.selectionAsync();
                scrollToBottom(true);
              }}
              className="absolute bottom-3 right-4 z-40 bg-theme-accent-strong w-10 h-10 rounded-full items-center justify-center border border-white/20"
            >
              <Ionicons name="chevron-down" size={22} color="white" />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Bottom Input Area */}
        <View
          style={{ paddingBottom: isKeyboardVisible ? (Platform.OS === 'ios' ? 8 : 12) : Math.max(tabBarOccupied + 8, 96) }}
          className="px-3 pt-1 bg-theme-bg"
        >
          {!aiEnabled ? (
            // No chat, voice or photos reach the coach until AI processing is allowed.
            <AiOffNotice
              message={user?.aiConsent === false ? t('aiConsent.offInputHint') : t('aiConsent.pendingInputHint')}
            />
          ) : isOutOfTokens ? (
            // Today's budget is spent: nothing more goes to the coach (the server would answer
            // with the same notice). Free athletes see their midnight reset + rooka+ 10x upgrade; paid ones get it back at midnight.
            hasSubscriptionTier(user?.subscription_tier) ? (
              <View className="bg-theme-card rounded-[20px] px-4 py-3 border border-theme-border flex-row items-center gap-3 opacity-90">
                <Ionicons name="moon-outline" size={18} color={theme.textSecondary} />
                <Text className="flex-1 text-xs text-theme-muted font-medium leading-4">
                  {t('coach.outOfMessagesPaid')}
                </Text>
              </View>
            ) : (
              <View className="bg-theme-card rounded-[20px] px-4 py-3.5 border border-theme-border gap-y-2.5">
                <View className="flex-row items-start gap-2.5">
                  <View className="w-7 h-7 rounded-full bg-theme-accent/15 items-center justify-center mt-0.5">
                    <Ionicons name="moon-outline" size={15} color={theme.tint} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-xs font-bold text-theme-text font-rajdhani">
                      {t('membership.outOfMessagesTitle')}
                    </Text>
                    <Text className="text-xs text-theme-muted leading-4 mt-0.5">
                      {t('membership.outOfMessagesBody')}
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    presentPaywall('out_of_messages');
                  }}
                  activeOpacity={0.85}
                  className="bg-theme-accent-strong py-2.5 px-4 rounded-button flex-row items-center justify-center gap-1.5"
                >
                  <Ionicons name="sparkles" size={14} color="#FFFFFF" />
                  <Text className="text-xs font-bold text-white font-rajdhani">
                    {t('membership.ctaUpgrade')}
                  </Text>
                </TouchableOpacity>
              </View>
            )
          ) : (
          <>
          {replyingTo ? (
            <ReplyComposerBar
              replyTo={replyingTo}
              coachName={getCoachDisplayName(user)}
              onCancel={() => {
                Haptics.selectionAsync();
                setReplyingTo(null);
              }}
            />
          ) : null}
          <View className="bg-theme-card rounded-[24px] px-3 py-1.5 border border-theme-border flex-row items-end gap-2 min-h-[48px]">
            {/* Attach button: pinned to the top edge, so it moves up as the text grows */}
            {!isRecording && !isTranscribing && (
              <View className="self-start pt-1">
                <TouchableOpacity
                  onPress={() => handlePickImage()}
                  hitSlop={6}
                  className="w-9 h-9 rounded-full bg-theme-bg border border-theme-border items-center justify-center active:opacity-70"
                >
                  <Ionicons name="attach-outline" size={18} color={theme.tint} />
                </TouchableOpacity>
              </View>
            )}

            {/* Center Area: Recording State / Transcribing State / Text Input */}
            {isRecording ? (
              <View className="flex-1 flex-row items-center justify-between py-2 px-1">
                <TouchableOpacity
                  onPress={handleCancelRecording}
                  hitSlop={8}
                  className="w-8 h-8 rounded-full bg-rose-500/15 items-center justify-center mr-2 active:opacity-70"
                >
                  <Ionicons name="trash-outline" size={17} color="#EF4444" />
                </TouchableOpacity>
                <View className="flex-1 flex-row items-center gap-2">
                  <Animated.View style={{ opacity: pulseAnim }} className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  <Text className="text-theme-text text-sm font-semibold">
                    {t('coachExtra.voiceRecording', 'Recording...')}
                  </Text>
                </View>
                <Text className="text-rose-500 text-sm font-bold font-mono mr-2">
                  {formatRecordDuration(recordDurationMs)}
                </Text>
              </View>
            ) : isTranscribing ? (
              <View className="flex-1 flex-row items-center gap-2.5 py-2.5 px-2">
                <ActivityIndicator size="small" color={theme.tint} />
                <Text className="text-theme-textSecondary text-sm font-medium">
                  {t('coachExtra.voiceTranscribing', 'Transcribing...')}
                </Text>
              </View>
            ) : (
              <View className="flex-1 justify-center py-1">
                {selectedImages.length > 0 || pendingImageCount > 0 ? (
                  <View className="mb-2 flex-row flex-wrap gap-2">
                    {selectedImages.map((imgUri, idx) => (
                      <View key={`thumb-${idx}`} className="relative">
                        <TouchableOpacity activeOpacity={0.85} onPress={() => setPreviewImage(imgUri)}>
                          <Image source={{ uri: imgUri }} style={{ width: 44, height: 44, borderRadius: 8 }} contentFit="cover" />
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleRemoveImage(idx)}
                          className="absolute -top-1.5 -right-1.5 bg-semantic-error w-4 h-4 rounded-full items-center justify-center"
                        >
                          <Ionicons name="close" size={10} color="white" />
                        </TouchableOpacity>
                      </View>
                    ))}
                    {Array.from({ length: pendingImageCount }).map((_, idx) => (
                      <View
                        key={`pending-thumb-${idx}`}
                        style={{ width: 44, height: 44, borderRadius: 8 }}
                        className="bg-theme-bg border border-theme-border items-center justify-center"
                      >
                        <ActivityIndicator size="small" color={theme.tint} />
                      </View>
                    ))}
                  </View>
                ) : null}

                <Text
                  pointerEvents="none"
                  accessible={false}
                  importantForAccessibility="no-hide-descendants"
                  onLayout={(e) => {
                    const h = Math.min(INPUT_MAX_HEIGHT, Math.max(INPUT_MIN_HEIGHT, Math.round(e.nativeEvent.layout.height)));
                    // A real change is a whole line (22pt). Smaller ones are pixel rounding, and
                    // following them made the box and the chat above it shake by 1pt, over and over.
                    setInputHeight((prev) => (Math.abs(h - prev) < 4 ? prev : h));
                  }}
                  className="text-base"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    opacity: 0,
                    paddingTop: Platform.OS === 'ios' ? 4 : 2,
                    paddingBottom: Platform.OS === 'ios' ? 4 : 2,
                    lineHeight: 22,
                  }}
                >
                  {/* A trailing newline only takes up a line once something follows it */}
                  {inputText ? (inputText.endsWith('\n') ? `${inputText} ` : inputText) : ' '}
                </Text>
                <RNTextInput
                  ref={inputRef}
                  placeholder={t('coach.askCoach', 'Ask your coach...')}
                  placeholderTextColor={theme.textSecondary}
                  value={inputText}
                  onChangeText={(text) => {
                    // A late autocorrection right after sending: ignore it, so the box stays empty.
                    // (Only state is skipped; touching the native input here upset the keyboard handling.)
                    if (Date.now() - sentAtRef.current < 400) return;
                    setInputText(text);
                  }}

                  // Return sends instead of inserting a newline, so the native view never
                  // lays out an extra line that sticks around after the input is cleared.
                  submitBehavior="submit"
                  onSubmitEditing={() => handleSend()}
                  multiline={true}
                  returnKeyType="default"
                  className="text-theme-text text-base"
                  style={{
                    height: inputHeight,
                    paddingTop: Platform.OS === 'ios' ? 4 : 2,
                    paddingBottom: Platform.OS === 'ios' ? 4 : 2,
                    lineHeight: 22,
                  }}
                />
              </View>
            )}

            {/* Right Action Button */}
            <View className="pb-1">
              {isTranscribing || pendingImageCount > 0 ? (
                <View className="w-9 h-9 rounded-full bg-theme-bg border border-theme-border items-center justify-center">
                  <ActivityIndicator size="small" color={theme.tint} />
                </View>
              ) : isRecording ? (
                <TouchableOpacity
                  onPress={handleStopRecording}
                  className="w-9 h-9 rounded-full bg-rose-500 items-center justify-center active:opacity-80"
                >
                  <Ionicons name="stop" size={16} color="#FFFFFF" />
                </TouchableOpacity>
              ) : inputText.trim().length > 0 || selectedImages.length > 0 ? (
                <TouchableOpacity
                  onPress={() => handleSend()}
                  disabled={sending}
                  className="w-9 h-9 rounded-full bg-theme-accent-strong items-center justify-center active:opacity-80"
                >
                  <Ionicons name="arrow-up" size={18} color="#FFFFFF" />
                </TouchableOpacity>
              ) : VOICE_NOTES_ENABLED ? (
                <TouchableOpacity
                  onPress={handleStartRecording}
                  className="w-9 h-9 rounded-full bg-theme-bg border border-theme-border items-center justify-center active:opacity-70"
                >
                  <Ionicons
                    name="mic-outline"
                    size={17}
                    color={theme.textSecondary}
                  />
                </TouchableOpacity>
              ) : (
                <View className="w-9 h-9 rounded-full bg-theme-bg border border-theme-border items-center justify-center">
                  <Ionicons name="arrow-up" size={18} color={theme.textSecondary} />
                </View>
              )}
            </View>
          </View>
          </>
          )}
        </View>
      </Reanimated.View>
    </View>
  );
}
