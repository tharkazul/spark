import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React from 'react';
import { Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';

import { getLocalizedDayName } from '../../dashboard/DetailedDayCard';
import { useLanguage } from '../../../context/LanguageContext';
import { SemanticColors, sportColor } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { DayAgenda } from '../../../types/dashboard';
import { getSportColorKey, getSportGlyph } from '../../ui/SportMedallion';
import { groupTodaySessions } from './todaySessions';

interface TodayWeekStripProps {
  /** The current Monday-to-Sunday week. */
  week: DayAgenda[];
  onPressDay: (index: number) => void;
  /** The Week page's open day: it gets the ring instead of today. */
  selectedIndex?: number;
  /** Day letters above the circles (Week page) instead of below (Today). */
  labelsAbove?: boolean;
}

/** "#RRGGBB" + two-digit hex alpha. */
const withAlpha = (hex: string, alpha: string) => (hex.length === 7 ? hex + alpha : hex);

/**
 * The day's first session for the circle (both legs when it is a brick), or else its
 * first unplanned activity, whether the day is done, and how many sessions it holds.
 */
function summarizeDay(day: DayAgenda) {
  const sessions = groupTodaySessions(day.workouts);
  const planned = sessions.flat();
  const unplanned = day.unplannedActivities || [];
  const legs = sessions[0]
    ? sessions[0].map((w) => ({ sport: w.type || w.sport, title: w.title }))
    : unplanned[0]
    ? [{ sport: String(unplanned[0].sport_type || unplanned[0].type || 'RUN'), title: unplanned[0].name }]
    : [];
  const done = planned.length > 0 ? planned.every((w) => w.isCompleted) : unplanned.length > 0;
  const titles = [...planned.map((w) => w.title), ...unplanned.map((a) => a.name)].filter(Boolean);
  return { legs, done, titles, count: sessions.length + unplanned.length };
}

/**
 * The week on the Today screen: one circle per day with that day's sport, a green check
 * once it is done, and a ring around today. A brick day splits its circle, bike left and
 * run right, like the old week hero's two-part capsule. Tapping a day opens it in the
 * Week view. The Week page uses the same strip with the ring on its open day.
 */
export function TodayWeekStrip({ week, onPressDay, selectedIndex, labelsAbove = false }: TodayWeekStripProps) {
  const { t } = useLanguage();
  const theme = useTheme();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { width } = useWindowDimensions();
  // Seven circles across the screen less its 16 pt margins, with room for today's ring.
  const size = Math.max(32, Math.min(44, Math.floor((width - 32) / 7) - 10));
  const ring = size + 10;

  return (
    <View className="flex-row justify-between">
      {week.map((day, idx) => {
        const { legs, done, titles, count } = summarizeDay(day);
        const lead = legs[0];
        const missed = Boolean(lead) && day.isPast && !day.isToday && !done;
        const paint = legs.map((leg) => {
          const color = sportColor(getSportColorKey(leg.sport, leg.title), scheme);
          return {
            ...leg,
            color,
            fill: withAlpha(color, missed ? '14' : '29'),
            glyph: missed ? withAlpha(color, '73') : color,
          };
        });
        const color = paint[0]?.color ?? theme.textSecondary;
        const dayName = getLocalizedDayName(day.dayName, t);
        const ringed = selectedIndex === undefined ? day.isToday : idx === selectedIndex;
        const label = (
          <Text
            className={`text-xs ${day.isToday ? 'font-extrabold' : ringed ? 'font-extrabold text-theme-text' : 'font-bold text-theme-muted'}`}
            style={day.isToday ? { color: theme.tint } : undefined}
          >
            {dayName.charAt(0)}
          </Text>
        );

        return (
          <TouchableOpacity
            key={day.fullDate || idx}
            onPress={() => onPressDay(idx)}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityState={selectedIndex === undefined ? undefined : { selected: ringed }}
            accessibilityLabel={[dayName, ...titles, done ? t('common.done', 'Done') : null].filter(Boolean).join(', ')}
            className="items-center gap-1.5"
            style={{ width: ring }}
          >
            {labelsAbove ? label : null}
            <View
              style={{
                width: ring,
                height: ring,
                borderRadius: ring / 2,
                borderWidth: 2,
                borderColor: ringed ? theme.tint : 'transparent',
              }}
              className="items-center justify-center"
            >
              <View
                style={{
                  width: size,
                  height: size,
                  borderRadius: size / 2,
                  backgroundColor: paint.length === 1 ? paint[0].fill : paint.length ? undefined : theme.inset,
                }}
                className="items-center justify-center"
              >
                {paint.length > 1 ? (
                  // A brick: one half per leg, a hairline seam between them.
                  <View
                    style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', flexDirection: 'row', gap: 1.5 }}
                  >
                    {paint.slice(0, 2).map((leg, i) => (
                      <View
                        key={i}
                        style={{ flex: 1, backgroundColor: leg.fill, alignItems: i === 0 ? 'flex-end' : 'flex-start', paddingHorizontal: 1 }}
                        className="justify-center"
                      >
                        <MaterialCommunityIcons
                          name={getSportGlyph(leg.sport, leg.title)}
                          size={Math.round(size * 0.38)}
                          color={leg.glyph}
                        />
                      </View>
                    ))}
                  </View>
                ) : lead ? (
                  <MaterialCommunityIcons
                    name={getSportGlyph(lead.sport, lead.title)}
                    size={Math.round(size * 0.52)}
                    color={paint[0].glyph}
                  />
                ) : (
                  <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: theme.textSecondary }} />
                )}
                {count > 1 ? (
                  <View
                    style={{ position: 'absolute', top: -2, right: -2, backgroundColor: theme.background, borderRadius: 8, padding: 1.5 }}
                  >
                    <View style={{ minWidth: 14, height: 14, borderRadius: 7, backgroundColor: color }} className="items-center justify-center px-0.5">
                      <Text style={{ fontSize: 9, lineHeight: 11, color: theme.background }} className="font-extrabold">
                        {count}
                      </Text>
                    </View>
                  </View>
                ) : null}
              </View>
              {done ? (
                <View
                  style={{ position: 'absolute', right: 0, bottom: 0, backgroundColor: theme.background, borderRadius: 10, padding: 2 }}
                >
                  <View
                    style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: SemanticColors.success.main }}
                    className="items-center justify-center"
                  >
                    <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                  </View>
                </View>
              ) : null}
            </View>
            {labelsAbove ? null : label}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}
