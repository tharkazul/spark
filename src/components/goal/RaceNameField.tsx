import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../hooks/use-theme';
import { racesApi } from '../../services/apiServices';
import { RaceSuggestion } from '../../utils/racePick';

/**
 * Race name with suggestions from rooka's race list. Picking one is optional: whatever the athlete
 * types stays, and without a connection it is a plain text field.
 */
export function RaceNameField({
  value,
  disabled,
  label,
  placeholder,
  inputClassName = 'p-2.5 border-theme-border',
  formatDate,
  onChangeText,
  onPick,
}: {
  value: string;
  disabled?: boolean;
  label: string;
  placeholder: string;
  inputClassName?: string;
  formatDate: (date: string) => string;
  onChangeText: (text: string) => void;
  onPick: (race: RaceSuggestion) => void;
}) {
  const theme = useTheme();
  const { t } = useLanguage();
  const [results, setResults] = useState<RaceSuggestion[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only the answer to the latest search may show.
  const latest = useRef(0);

  const stop = () => {
    latest.current += 1;
    if (timer.current) clearTimeout(timer.current);
    if (hideTimer.current) clearTimeout(hideTimer.current);
  };
  useEffect(() => stop, []);

  const handleChange = (text: string) => {
    onChangeText(text);
    stop();
    if (text.trim().length < 2) {
      setResults([]);
      return;
    }
    const search = latest.current;
    timer.current = setTimeout(async () => {
      const races = await racesApi.search(text.trim()).catch(() => []);
      if (latest.current === search) setResults(races);
    }, 250);
  };

  const close = () => {
    stop();
    setResults([]);
  };

  return (
    <View className="gap-1">
      <TextInput
        editable={!disabled}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        autoCorrect={false}
        value={value}
        onChangeText={handleChange}
        // A tap on a suggestion can take the focus first, so the list closes just after it.
        onBlur={() => {
          hideTimer.current = setTimeout(close, 200);
        }}
        className={`${inputClassName} bg-theme-card border rounded-control text-theme-text text-xs font-bold`}
      />
      {results.length > 0 && !disabled ? (
        <View className="bg-theme-card border border-theme-border rounded-control overflow-hidden">
          {results.map((race, i) => {
            const place = [race.city, race.country].filter(Boolean).join(', ');
            const details = [race.date ? formatDate(race.date) : t('onboarding.raceDateUnknown'), place].filter(Boolean).join(' · ');
            return (
              <Pressable
                key={race.name}
                accessibilityRole="button"
                accessibilityLabel={`${race.name}, ${details}`}
                onPress={() => {
                  close();
                  onPick(race);
                }}
                className={`flex-row items-center gap-2 px-2.5 py-2.5 min-h-[44px] ${i > 0 ? 'border-t border-theme-border' : ''}`}
              >
                <Ionicons name="flag-outline" size={14} color={theme.tint} />
                <View className="flex-1">
                  <Text className="text-theme-text text-xs font-bold">{race.name}</Text>
                  <Text className="text-theme-muted text-xs">{details}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
