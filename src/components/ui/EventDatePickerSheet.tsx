import React, { useEffect, useState } from 'react';
import { useTheme } from '@/hooks/use-theme';
import { View, Text, ScrollView } from 'react-native';
import { ScalePressable } from './ScalePressable';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { BottomSheetModal, BottomSheetHeader } from './BottomSheetModal';
import { useLanguage } from '../../context/LanguageContext';

export interface EventDatePickerSheetProps {
  visible: boolean;
  /** Currently selected date, `YYYY-MM-DD`. Empty or absent starts on today. */
  value?: string;
  onClose: () => void;
  onConfirm: (dateStr: string) => void;

  /** Sheet heading. */
  title?: string;
  /** Caption above the big formatted date. */
  previewLabel?: string;
  confirmLabel?: string;
  /** Refuse dates before today, and say why. Onboarding needs this. */
  disallowPast?: boolean;
  pastWarning?: string;
  /**
   * Earliest selectable year. Defaults to the current year; the year stepper
   * will not go below it.
   */
  minYear?: number;
}

function parseDateString(dateStr?: string): Date | null {
  if (!dateStr || !dateStr.includes('-')) return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => isNaN(n))) return null;
  const parsed = new Date(parts[0], parts[1] - 1, parts[2]);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function toDateString(year: number, monthIndex: number, day: number) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatDateDisplay(dateStr: string, locale: string = 'en-US') {
  const parsed = parseDateString(dateStr);
  if (!parsed) return dateStr;
  return parsed.toLocaleDateString(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * The event date picker: year stepper, month grid, day strip and quick presets.
 *
 * Lifted out of GoalsTab so onboarding can use the same sheet rather than
 * maintaining a second, worse three-column roller alongside it.
 */
export const EventDatePickerSheet: React.FC<EventDatePickerSheetProps> = ({
  visible,
  value,
  onClose,
  onConfirm,
  title,
  previewLabel,
  confirmLabel,
  disallowPast = false,
  pastWarning,
  minYear,
}) => {
  const theme = useTheme();
  const { t, language } = useLanguage();

  const localeMap: Record<string, string> = {
    en: 'en-US',
    nl: 'nl-NL',
    de: 'de-DE',
    es: 'es-ES',
    fr: 'fr-FR',
    pt: 'pt-PT',
  };
  const activeLocale = localeMap[language] || 'en-US';

  const activeTitle = title ?? t('datePicker.selectDate');
  const activePreviewLabel = previewLabel ?? t('datePicker.selectedDate');
  const activeConfirmLabel = confirmLabel ?? t('datePicker.confirmDate');
  const activePastWarning = pastWarning ?? t('datePicker.dateInPast');

  const presets = React.useMemo(() => [
    { months: 1, label: t('datePicker.plus1Month') },
    { months: 3, label: t('datePicker.plus3Months') },
    { months: 6, label: t('datePicker.plus6Months') },
    { months: 12, label: t('datePicker.plus1Year') },
  ], [t]);

  const monthNames = React.useMemo(() => {
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(2026, i, 1);
      const str = d.toLocaleDateString(activeLocale, { month: 'short' });
      return str.charAt(0).toUpperCase() + str.slice(1);
    });
  }, [activeLocale]);
  const thisYear = new Date().getFullYear();
  const floorYear = minYear ?? thisYear;

  const [pickerYear, setPickerYear] = useState<number>(floorYear);
  const [pickerMonth, setPickerMonth] = useState<number>(new Date().getMonth());
  const [pickerDay, setPickerDay] = useState<number>(new Date().getDate());

  // Re-seed from `value` each time the sheet opens, so reopening after a cancel
  // shows the saved date rather than whatever was last scrolled to.
  useEffect(() => {
    if (!visible) return;
    const initial = parseDateString(value) ?? new Date();
    const year = Math.max(floorYear, initial.getFullYear());
    const month = initial.getMonth();
    const maxDays = new Date(year, month + 1, 0).getDate();
    setPickerYear(year);
    setPickerMonth(month);
    setPickerDay(Math.min(initial.getDate(), maxDays));
  }, [visible, value, floorYear]);

  const daysInSelectedMonth = new Date(pickerYear, pickerMonth + 1, 0).getDate();
  const selectedDateStr = toDateString(pickerYear, pickerMonth, pickerDay);

  const todayMidnightTs = React.useMemo(() => {
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    return t0.getTime();
  }, [visible]);

  const weekdayHeaders = React.useMemo(
    () => [
      t('days.monShort', 'Mon'),
      t('days.tueShort', 'Tue'),
      t('days.wedShort', 'Wed'),
      t('days.thuShort', 'Thu'),
      t('days.friShort', 'Fri'),
      t('days.satShort', 'Sat'),
      t('days.sunShort', 'Sun'),
    ],
    [t]
  );

  // Build Monday-first 7-column calendar rows so every column aligns pixel-for-pixel.
  const calendarRows = React.useMemo(() => {
    const firstWeekdayMondayFirst = (new Date(pickerYear, pickerMonth, 1).getDay() + 6) % 7;
    const cells: (number | null)[] = [
      ...Array.from({ length: firstWeekdayMondayFirst }, () => null),
      ...Array.from({ length: daysInSelectedMonth }, (_, i) => i + 1),
    ];
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }
    const rows: (number | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) {
      rows.push(cells.slice(i, i + 7));
    }
    return rows;
  }, [pickerYear, pickerMonth, daysInSelectedMonth]);

  const isInPast = React.useMemo(() => {
    if (!disallowPast) return false;
    const selected = new Date(pickerYear, pickerMonth, pickerDay);
    return selected.getTime() < todayMidnightTs;
  }, [disallowPast, pickerYear, pickerMonth, pickerDay, todayMidnightTs]);

  // Changing month or year can strand the day on the 31st of a 30-day month.
  const selectMonth = (monthIndex: number) => {
    setPickerMonth(monthIndex);
    const maxDays = new Date(pickerYear, monthIndex + 1, 0).getDate();
    setPickerDay((d) => Math.min(d, maxDays));
  };

  const stepYear = (delta: number) => {
    setPickerYear((y) => {
      const next = Math.max(floorYear, y + delta);
      const maxDays = new Date(next, pickerMonth + 1, 0).getDate();
      setPickerDay((d) => Math.min(d, maxDays));
      return next;
    });
  };

  const applyPreset = (monthsToAdd: number) => {
    Haptics.selectionAsync();
    const d = new Date();
    d.setMonth(d.getMonth() + monthsToAdd);
    setPickerYear(Math.max(floorYear, d.getFullYear()));
    setPickerMonth(d.getMonth());
    // Clamp to 28 so a preset never lands on a day the target month lacks.
    setPickerDay(Math.min(d.getDate(), 28));
  };

  const handleConfirm = () => {
    if (isInPast) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onConfirm(selectedDateStr);
    onClose();
  };

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      contentClassName="px-5 pt-3 max-h-[90%]"
      solidClassName="bg-theme-bg"
      header={
        <View className="flex-row items-center justify-between mb-4 pb-3 border-b border-theme-border/50">
          <View className="flex-row items-center gap-2">
            <Ionicons name="calendar-outline" size={20} color={theme.tint} />
            <Text className="text-lg font-extrabold text-theme-text">{activeTitle}</Text>
          </View>
        </View>
      }
    >

      <ScrollView
        showsVerticalScrollIndicator={false}
        bounces={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Formatted preview */}
        <View className="p-3 bg-theme-card border border-theme-accent/30 rounded-control mb-3.5 items-center">
          <Text className="text-xs font-bold text-theme-muted">{activePreviewLabel}</Text>
          <Text className="text-lg font-extrabold text-theme-accent mt-0.5">
            {formatDateDisplay(selectedDateStr, activeLocale)}
          </Text>
        </View>

        {isInPast && (
          <View className="mb-3.5 p-2 bg-semantic-error/10 border border-semantic-error/30 rounded-lg flex-row items-center justify-center gap-2">
            <Ionicons name="warning-outline" size={16} color="#ef4444" />
            <Text className="text-semantic-error text-xs font-bold text-center">{activePastWarning}</Text>
          </View>
        )}

        {/* Quick presets */}
        <Text className="text-xs font-bold text-theme-muted mb-1.5">{t('datePicker.quickPresets')}</Text>
        <View className="flex-row flex-wrap gap-2 mb-3.5">
          {presets.map((preset) => (
            <ScalePressable
              key={preset.label}
              onPress={() => applyPreset(preset.months)}
              activeScale={0.94}
              haptic="selection"
              className="px-3 py-1.5 bg-theme-card border border-theme-border rounded-control"
            >
              <Text className="text-xs font-bold text-theme-text">{preset.label}</Text>
            </ScalePressable>
          ))}
        </View>

        {/* Year stepper */}
        <View className="flex-row items-center justify-between mb-3 bg-theme-card p-2 rounded-control">
          <Text className="text-xs font-bold text-theme-muted">{t('datePicker.year')}</Text>
          <View className="flex-row items-center gap-3">
            <ScalePressable
              onPress={() => stepYear(-1)}
              disabled={pickerYear <= floorYear}
              activeScale={0.88}
              haptic="light"
              className={`p-1 ${pickerYear <= floorYear ? 'opacity-30' : ''}`}
            >
              <Ionicons name="chevron-back" size={18} color={theme.tint} />
            </ScalePressable>
            <Text className="text-sm font-extrabold text-theme-text font-mono">{pickerYear}</Text>
            <ScalePressable onPress={() => stepYear(1)} activeScale={0.88} haptic="light" className="p-1">
              <Ionicons name="chevron-forward" size={18} color={theme.tint} />
            </ScalePressable>
          </View>
        </View>

        {/* Month grid */}
        <Text className="text-xs font-bold text-theme-muted mb-1.5">{t('datePicker.month')}</Text>
        <View className="flex-row flex-wrap gap-1.5 mb-3.5">
          {monthNames.map((mName, idx) => {
            const isSelected = pickerMonth === idx;
            return (
              <ScalePressable
                key={mName}
                onPress={() => selectMonth(idx)}
                activeScale={0.94}
                haptic="selection"
                className={`w-[23.5%] py-2 rounded-lg items-center border ${
                  isSelected ? 'bg-theme-accent/15 border-theme-accent' : 'bg-theme-card border-theme-border/50'
                }`}
              >
                <Text className={`text-xs font-bold ${isSelected ? 'text-theme-accent' : 'text-theme-text'}`}>
                  {mName}
                </Text>
              </ScalePressable>
            );
          })}
        </View>

        {/* 7-Column Calendar Day Grid */}
        <Text className="text-xs font-bold text-theme-muted mb-1.5">{t('datePicker.dayOfMonth')}</Text>
        <View className="mb-4 gap-y-1.5">
          <View className="flex-row gap-1.5 mb-0.5">
            {weekdayHeaders.map((wd, idx) => (
              <View key={`wd-${idx}`} className="flex-1 items-center">
                <Text className="text-[11px] font-bold uppercase text-theme-muted" numberOfLines={1}>
                  {wd.slice(0, 3)}
                </Text>
              </View>
            ))}
          </View>

          {calendarRows.map((row, rIdx) => (
            <View key={`cal-row-${rIdx}`} className="flex-row gap-1.5">
              {row.map((dNum, cIdx) => {
                if (dNum === null) {
                  return <View key={`empty-${rIdx}-${cIdx}`} className="flex-1 h-9" />;
                }
                const isSelected = pickerDay === dNum;
                const isDayPast =
                  disallowPast && new Date(pickerYear, pickerMonth, dNum).getTime() < todayMidnightTs;

                return (
                  <ScalePressable
                    key={dNum}
                    disabled={isDayPast}
                    onPress={() => setPickerDay(dNum)}
                    activeScale={0.92}
                    haptic="selection"
                    className={`flex-1 h-9 rounded-xl items-center justify-center border ${
                      isSelected
                        ? 'bg-theme-accent/15 border-theme-accent'
                        : 'bg-theme-card border-theme-border/50'
                    } ${isDayPast && !isSelected ? 'opacity-35' : ''}`}
                  >
                    <Text
                      style={{ fontVariant: ['tabular-nums'] }}
                      className={`text-xs font-bold ${
                        isSelected ? 'text-theme-accent' : 'text-theme-text'
                      }`}
                    >
                      {dNum}
                    </Text>
                  </ScalePressable>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Confirm */}
      <ScalePressable
        onPress={handleConfirm}
        disabled={isInPast}
        activeScale={0.96}
        haptic="selection"
        className={`bg-theme-accent-strong py-3.5 rounded-xl items-center shadow-sm mt-1 ${
          isInPast ? 'opacity-40' : ''
        }`}
      >
        <Text className="text-white font-bold text-sm">{activeConfirmLabel}</Text>
      </ScalePressable>
    </BottomSheetModal>
  );
};
