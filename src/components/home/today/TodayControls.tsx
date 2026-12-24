import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, Pressable, Text, TouchableOpacity, View } from 'react-native';

import { BrandColors, SemanticColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';

interface TodayActionButtonProps {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  /** Green and quiet: the action already happened ("On device"). */
  done?: boolean;
  /** On the Next up card in dark mode, over its art: the dark-theme blue whatever the app's mode. */
  onMedia?: boolean;
  /** The quiet second action under a blue one (Cancel, Mark as resolved): same shape, inset fill. */
  secondary?: boolean;
  /** Icon colour of a secondary button; the text colour by default. */
  iconColor?: string;
  className?: string;
}

/**
 * The Today screen's one big button, from the redesign: 52 pt, 14 pt corners, icon and
 * bold label. The Next up card and the setup and survey cards all use this one, so a
 * new athlete never sees two blues or two shapes stacked on one screen. Blue is the
 * theme's: ultramarine in dark mode and on the dark Next up card, deep sky in light.
 */
export function TodayActionButton({
  label,
  icon,
  onPress,
  loading = false,
  disabled = false,
  done = false,
  onMedia = false,
  secondary = false,
  iconColor,
  className = '',
}: TodayActionButtonProps) {
  const theme = useTheme();
  const scheme = useColorScheme();
  const dark = onMedia || scheme === 'dark';
  const fill = dark ? BrandColors.accentDark : BrandColors.accentStrong;
  const doneText = onMedia ? '#FFFFFF' : theme.text;
  const labelColor = done ? doneText : secondary ? theme.text : '#FFFFFF';
  const glyphColor = done ? SemanticColors.success.main : secondary ? iconColor ?? theme.text : '#FFFFFF';

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading || done}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading || done, busy: loading }}
      accessibilityLabel={label}
      className={`h-[52px] flex-row items-center justify-center gap-2.5 px-4 rounded-control ${secondary && !done ? 'bg-theme-inset' : ''} ${className}`}
      style={
        done
          ? { backgroundColor: 'rgba(47, 182, 115, 0.18)', borderWidth: 1, borderColor: 'rgba(47, 182, 115, 0.45)' }
          : secondary
          ? { opacity: disabled && !loading ? 0.5 : 1 }
          : { backgroundColor: fill, opacity: disabled && !loading ? 0.5 : 1 }
      }
    >
      {loading ? (
        <ActivityIndicator size="small" color={secondary ? theme.text : '#FFFFFF'} />
      ) : (
        <>
          <Ionicons name={icon} size={20} color={glyphColor} />
          <Text
            className="text-base font-extrabold shrink"
            style={{ color: labelColor }}
            numberOfLines={1}
            // Beside two icon buttons, a long label shrinks a little before it's cut off.
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {label}
          </Text>
        </>
      )}
    </TouchableOpacity>
  );
}

/**
 * The square button beside a TodayActionButton (Invite, Send to device on the Week
 * page): same 52 pt height and corners, icon only, inset fill. Green once done.
 */
export function TodayIconButton({
  icon,
  label,
  onPress,
  loading = false,
  done = false,
  locked = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  /** Read out by screen readers; the button shows no text. */
  label: string;
  onPress: () => void;
  loading?: boolean;
  done?: boolean;
  /** Needs rooka+: a small lock on the icon, and the tap opens the paywall. */
  locked?: boolean;
}) {
  const theme = useTheme();
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={loading || done}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityState={{ disabled: loading || done, busy: loading }}
      accessibilityLabel={locked ? `${label}, rooka+` : label}
      className={`w-[52px] h-[52px] items-center justify-center rounded-control ${done ? '' : 'bg-theme-inset'}`}
      style={done ? { backgroundColor: 'rgba(47, 182, 115, 0.18)', borderWidth: 1, borderColor: 'rgba(47, 182, 115, 0.45)' } : undefined}
    >
      {loading ? (
        <ActivityIndicator size="small" color={theme.text} />
      ) : (
        <Ionicons name={done ? 'checkmark-circle' : icon} size={22} color={done ? SemanticColors.success.main : theme.text} />
      )}
      {locked ? (
        <View className="absolute top-1.5 right-1.5">
          <Ionicons name="lock-closed" size={11} color={theme.tint} />
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

/** The × that closes an optional card on the Today screen for good. */
export function TodayCloseButton({ onPress, label, disabled }: { onPress: () => void; label: string; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      hitSlop={8}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="w-8 h-8 items-center justify-center rounded-full bg-theme-inset"
    >
      <Ionicons name="close" size={16} color={theme.textSecondary} />
    </Pressable>
  );
}
