import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { getSportArt, SPORT_ART_FOCUS } from '../../utils/sportIcons';

export interface SportArtThumbProps {
  sport?: string;
  /** The session or activity title: it picks the art for sports the type alone doesn't name ("Hike"). */
  title?: string;
  size?: number;
  /** Corner radius; by default about a fifth of the size. */
  radius?: number;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

/**
 * A rounded square of the designer's sport art, in the light or dark version, cropped around
 * its subject: the thumbnail that replaces the 3D medallions wherever a workout is listed. A
 * rest day gets a moon instead, since there is no rest art. Below about 32pt the art can't be
 * read, so keep SportMedallion's flat glyph there.
 */
export function SportArtThumb({ sport, title, size = 48, radius, style, className = '' }: SportArtThumbProps) {
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const isRest = (sport || '').trim().toLowerCase() === 'rest';

  return (
    <View
      style={[
        { width: size, height: size, borderRadius: radius ?? Math.round(size * 0.22), borderWidth: StyleSheet.hairlineWidth },
        style,
      ]}
      className={`overflow-hidden bg-theme-inset border-theme-border items-center justify-center ${className}`}
    >
      {isRest ? (
        <Ionicons name="moon" size={Math.round(size * 0.4)} color={theme.textSecondary} />
      ) : (
        <Image
          source={getSportArt(sport, title, scheme)}
          contentFit="cover"
          contentPosition={SPORT_ART_FOCUS}
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
      )}
    </View>
  );
}
