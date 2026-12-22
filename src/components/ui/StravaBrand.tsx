import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';

/**
 * Strava's own artwork and wording, from developers.strava.com/guidelines (files unchanged).
 * The rules: the connect button is their image at 48pt high, a link back says exactly
 * "View on Strava" in bold, underline or #FC5200, and logos are never recoloured or changed.
 * None of it is translated: the button is an image, and the link text is prescribed.
 */
const STRAVA_ORANGE = '#FC5200';

export function ConnectWithStravaButton({
  onPress,
  loading = false,
  className = '',
}: {
  onPress: () => void;
  loading?: boolean;
  className?: string;
}) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      disabled={loading}
      accessibilityRole="button"
      accessibilityLabel="Connect with Strava"
      accessibilityState={{ busy: loading, disabled: loading }}
      className={`self-center items-center justify-center ${className}`}
      style={{ width: 237, height: 48 }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={STRAVA_ORANGE} />
      ) : (
        <Image
          source={require('../../../assets/images/strava/btn_strava_connect_with_orange.png')}
          style={{ width: 237, height: 48 }}
          contentFit="contain"
          accessible={false}
        />
      )}
    </Pressable>
  );
}

/** Under or next to Strava data. The orange logo has black letters, so dark mode gets the white one. */
export function PoweredByStrava({ className = '' }: { className?: string }) {
  const isDark = useColorScheme() === 'dark';
  return (
    <View className={className} accessible accessibilityRole="image" accessibilityLabel="Powered by Strava">
      <Image
        source={
          isDark
            ? require('../../../assets/images/strava/api_logo_pwrdBy_strava_horiz_white.png')
            : require('../../../assets/images/strava/api_logo_pwrdBy_strava_horiz_orange.png')
        }
        style={{ width: 138, height: 14 }}
        contentFit="contain"
        accessible={false}
      />
    </View>
  );
}

/** For the athlete's own activity: opens it in the Strava app, or on strava.com without the app. */
export function ViewOnStrava({ url, className = '' }: { url?: string | null; className?: string }) {
  if (!url) return null;
  return (
    <Pressable
      onPress={() => Linking.openURL(url).catch(() => {})}
      hitSlop={10}
      accessibilityRole="link"
      className={className}
    >
      <Text className="text-xs font-bold underline" style={{ color: STRAVA_ORANGE }}>
        View on Strava
      </Text>
    </Pressable>
  );
}
