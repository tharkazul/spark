import React, { useState } from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/hooks/use-theme';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SportArtThumb } from '../ui/SportArtThumb';
import { EventInvitePayload } from '../../types/chat';
import { formatRelativeDay } from '../../utils/format';

interface EventInviteCardProps {
  payload: EventInvitePayload;
  onAccept: (inviteId: number | string) => Promise<void>;
  onDecline: (inviteId: number | string) => Promise<void>;
}

export const EventInviteCard: React.FC<EventInviteCardProps> = ({
  payload,
  onAccept,
  onDecline,
}) => {
  const { t, language } = useLanguage();
    const theme = useTheme();
  const [status, setStatus] = useState<'pending' | 'accepted' | 'declined'>(payload.status || 'pending');

  const handleAccept = async () => {
    if (status === 'accepted') return;
    const prevStatus = status;
    // Optimistic UI update
    setStatus('accepted');

    try {
      await onAccept(payload.invite_id);
    } catch (e) {
      console.error('Failed to accept event invite, rolling back:', e);
      setStatus(prevStatus);
    }
  };

  const handleDecline = async () => {
    if (status === 'declined') return;
    const prevStatus = status;
    // Optimistic UI update
    setStatus('declined');

    try {
      await onDecline(payload.invite_id);
    } catch (e) {
      console.error('Failed to decline event invite, rolling back:', e);
      setStatus(prevStatus);
    }
  };

  return (
    <View className="my-3 bg-theme-card/90 border border-theme-border rounded-tile p-4 shadow-sm">
      <View className="flex-row items-center gap-3 mb-3">
        <SportArtThumb sport={payload.sport} title={payload.description} size={44} radius={10} />
        <View className="flex-1">
          <Text className="text-theme-text font-bold text-sm">
            {payload.inviter_name ? t('chatCards.invitedYou', { name: payload.inviter_name }) : t('chatCards.eventInvitation')}
          </Text>
          <Text className="text-theme-muted text-xs font-medium mt-0.5">
            {t(`sports.${String(payload.sport || '').toLowerCase()}`, payload.sport).toUpperCase()} • {payload.date ? formatRelativeDay(payload.date, language) : ''}
          </Text>
        </View>
      </View>

      {payload.description ? (
        <Text className="text-theme-text text-sm mb-3 font-normal leading-5">
          {payload.description}
        </Text>
      ) : null}

      {status === 'pending' ? (
        <View className="flex-row items-center gap-2 pt-3 border-t border-theme-border/60">
          <TouchableOpacity
            onPress={handleAccept}
            className="flex-1 bg-theme-accent-strong py-2.5 rounded-xl items-center justify-center flex-row gap-1.5 active:opacity-80"
          >
            <Ionicons name="checkmark" size={16} color="#FFFFFF" />
            <Text className="text-white font-bold text-xs">{t('chatCards.accept')}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleDecline}
            className="flex-1 bg-theme-bg border border-theme-border py-2.5 rounded-xl items-center justify-center flex-row gap-1.5 active:opacity-80"
          >
            <Ionicons name="close" size={16} color="#9CA3AF" />
            <Text className="text-theme-muted font-bold text-xs">{t('chatCards.decline')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View className="pt-3 border-t border-theme-border/60 flex-row items-center gap-2">
          <View
            className={`px-3 py-1.5 rounded-lg flex-row items-center gap-1.5 ${
              status === 'accepted' ? 'bg-semantic-success/15' : 'bg-semantic-error/15'
            }`}
          >
            <Ionicons
              name={status === 'accepted' ? 'checkmark-circle' : 'close-circle'}
              size={14}
              color={status === 'accepted' ? '#10B981' : '#EF4444'}
            />
            <Text
              className={`text-xs font-bold ${
                status === 'accepted' ? 'text-semantic-success' : 'text-semantic-error'
              }`}
            >
              {status === 'accepted' ? t('chatCards.invitationAccepted') : t('chatCards.invitationDeclined')}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
};
