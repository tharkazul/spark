import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/use-theme';
import { useLanguage } from '../../context/LanguageContext';
import { ReplyReference } from '../../types/chat';

/** Collapses markdown markers and newlines so quoted previews read cleanly in 1–2 lines. */
export function formatReplyPreviewText(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ReplyComposerBarProps {
  replyTo: ReplyReference;
  coachName: string;
  onCancel: () => void;
}

/** Greyed-out quoted preview banner docked above the chat input when replying to a specific message. */
export const ReplyComposerBar: React.FC<ReplyComposerBarProps> = ({
  replyTo,
  coachName,
  onCancel,
}) => {
  const theme = useTheme();
  const { t } = useLanguage();
  const isSelf = replyTo.role === 'user';
  const targetLabel = isSelf
    ? t('coach.yourself', 'yourself')
    : coachName;
  const preview = formatReplyPreviewText(replyTo.content) || t('coach.photoAttachment', 'Photo');

  return (
    <View className="mb-1.5 px-3 py-2 rounded-2xl bg-theme-card border border-theme-border flex-row items-center gap-2.5">
      <View
        style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, backgroundColor: theme.tint }}
      />
      <View className="flex-1 min-w-0">
        <View className="flex-row items-center gap-1 mb-0.5">
          <Ionicons name="arrow-undo" size={11} color={theme.tint} />
          <Text className="text-[11px] font-bold text-theme-accent-text" numberOfLines={1}>
            {t('coach.replyingTo', { name: targetLabel })}
          </Text>
        </View>
        <Text className="text-xs text-theme-muted leading-4" numberOfLines={2}>
          {preview}
        </Text>
      </View>
      <TouchableOpacity
        onPress={onCancel}
        hitSlop={10}
        accessibilityLabel={t('common.close', 'Close')}
        className="w-6 h-6 rounded-full bg-theme-bg border border-theme-border items-center justify-center active:opacity-70"
      >
        <Ionicons name="close" size={13} color={theme.textSecondary} />
      </TouchableOpacity>
    </View>
  );
};

interface QuotedReplyBubbleProps {
  replyTo: ReplyReference;
  isUserBubble: boolean;
  coachName: string;
  onPress?: () => void;
}

/** Compact greyed-out/translucent quoted preview rendered at the top of a sent reply bubble. */
export const QuotedReplyBubble: React.FC<QuotedReplyBubbleProps> = ({
  replyTo,
  isUserBubble,
  coachName,
  onPress,
}) => {
  const { t } = useLanguage();
  const authorLabel =
    replyTo.role === 'user' ? t('coach.you', 'You') : coachName;
  const preview = formatReplyPreviewText(replyTo.content) || t('coach.photoAttachment', 'Photo');

  return (
    <TouchableOpacity
      activeOpacity={onPress ? 0.75 : 1}
      disabled={!onPress}
      onPress={onPress}
      className={`mb-2 px-2.5 py-1.5 rounded-xl border-l-2 ${
        isUserBubble
          ? 'bg-black/15 border-white/65'
          : 'bg-theme-bg/80 border-theme-accent'
      }`}
    >
      <Text
        className={`text-[11px] font-bold mb-0.5 ${
          isUserBubble ? 'text-white/90' : 'text-theme-accent-text'
        }`}
        numberOfLines={1}
      >
        {authorLabel}
      </Text>
      <Text
        className={`text-xs leading-4 ${
          isUserBubble ? 'text-white/75' : 'text-theme-muted'
        }`}
        numberOfLines={2}
      >
        {preview}
      </Text>
    </TouchableOpacity>
  );
};
