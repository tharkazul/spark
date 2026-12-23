/**
 * Centralized formatting utilities adhering to the Rooka UI/UX Improvement Spec.
 * All functions accept an optional language code and use Intl for locale-aware formatting.
 */

/**
 * Seconds of a "time" step: minutes, unless it clearly holds seconds. A copy of
 * timeStepSeconds in domain/stepUnits.ts (ROO-30): this file stays free of imports because
 * the server's tests load it with plain Node. stepUnits.test.ts checks the two agree.
 */
export function timeStepSecondsForFormat(step: { type?: string | null; condition_value?: unknown }): number {
  const v = Number(step?.condition_value) || 0;
  if (v <= 0) return 0;
  const short = ['warmup', 'cooldown', 'rest', 'recovery'].includes(String(step?.type || '').toLowerCase());
  return Math.round((short && v >= 60) || (v > 180 && v % 30 === 0) ? v : v * 60);
}

function parseDateInput(date: string | Date): Date {
  if (date instanceof Date) return date;
  if (typeof date === 'string') {
    // If it's a date-only string like "YYYY-MM-DD", treat it in local timezone components
    const dateMatch = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateMatch) {
      const year = parseInt(dateMatch[1], 10);
      const month = parseInt(dateMatch[2], 10) - 1;
      const day = parseInt(dateMatch[3], 10);
      return new Date(year, month, day);
    }
    return new Date(date);
  }
  return new Date();
}

/**
 * Returns "Today", "Yesterday", "Tomorrow", or formatted like "Mon 28 Sep"
 */
export function formatRelativeDay(dateInput: string | Date, locale: string = 'en'): string {
  const date = parseDateInput(dateInput);
  if (isNaN(date.getTime())) return String(dateInput);

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  const diffTime = target.getTime() - today.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  // Localized relative labels
  const relativeLabels: Record<string, { today: string; yesterday: string; tomorrow: string }> = {
    en: { today: 'Today', yesterday: 'Yesterday', tomorrow: 'Tomorrow' },
    nl: { today: 'Vandaag', yesterday: 'Gisteren', tomorrow: 'Morgen' },
    de: { today: 'Heute', yesterday: 'Gestern', tomorrow: 'Morgen' },
    es: { today: 'Hoy', yesterday: 'Ayer', tomorrow: 'Mañana' },
    fr: { today: "Aujourd'hui", yesterday: 'Hier', tomorrow: 'Demain' },
    pt: { today: 'Hoje', yesterday: 'Ontem', tomorrow: 'Amanhã' },
  };

  const labels = relativeLabels[locale] || relativeLabels.en;

  if (diffDays === 0) return labels.today;
  if (diffDays === -1) return labels.yesterday;
  if (diffDays === 1) return labels.tomorrow;

  try {
    const formatter = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
    return formatter.format(date);
  } catch {
    return date.toLocaleDateString(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  }
}

/**
 * Returns formatted relative day with time, e.g. "Today, 07:52" or "Mon 28 Sep, 19:10"
 */
export function formatRelativeDayAndTime(dateInput: string | Date, locale: string = 'en'): string {
  const dayStr = formatRelativeDay(dateInput, locale);
  if (!dateInput) return dayStr;
  try {
    const d = new Date(dateInput);
    if (!isNaN(d.getTime())) {
      const isString = typeof dateInput === 'string';
      if (!isString || dateInput.includes('T') || dateInput.includes(':')) {
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return `${dayStr}, ${hh}:${mm}`;
      }
    }
  } catch {}
  return dayStr;
}

/**
 * Formats duration in minutes to e.g. "38 min" or "1 h 05"
 */
export function formatDuration(mins: number): string {
  if (!mins || isNaN(mins) || mins <= 0) return '0 min';
  const totalMins = Math.round(mins);
  if (totalMins < 60) {
    return `${totalMins} min`;
  }
  const hours = Math.floor(totalMins / 60);
  const remainingMins = totalMins % 60;
  return `${hours} h ${remainingMins < 10 ? '0' : ''}${remainingMins}`;
}

/**
 * Formats seconds into clock time e.g. "38:00" or "1:05:12"
 */
export function formatClock(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '00:00';
  const totalSecs = Math.round(seconds);
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;

  const mm = mins < 10 ? `0${mins}` : `${mins}`;
  const ss = secs < 10 ? `0${secs}` : `${secs}`;

  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Format any number with locale-awareness and fraction digit limits.
 * Uses Intl.NumberFormat to avoid floating point artifacts (e.g. 74.1999999 -> 74.2).
 */
export function formatNumber(
  value: number | null | undefined,
  options?: Intl.NumberFormatOptions,
  locale: string = 'en'
): string {
  if (value === null || value === undefined || isNaN(value)) return '0';
  try {
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    if (options?.maximumFractionDigits !== undefined) {
      return value.toFixed(options.maximumFractionDigits);
    }
    return String(value);
  }
}

/**
 * Format integer values (XP, points, HR, power, cadence, elevation, etc.)
 */
export function formatInteger(value: number | null | undefined, locale: string = 'en'): string {
  return formatNumber(value, { maximumFractionDigits: 0 }, locale);
}

/**
 * Format rooka points with clean thousands grouping (e.g. 2,291 instead of decimal-like 2.291)
 */
export function formatRookaPoints(points: number | null | undefined): string {
  if (points === null || points === undefined || isNaN(points)) return '0';
  return Math.round(points).toLocaleString('en-US');
}

/**
 * Format coach AI tokens cleanly (e.g. 14,823 or 500k)
 */
export function formatTokens(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined || isNaN(tokens)) return '0';
  const rounded = Math.round(tokens);
  if (rounded >= 100000) {
    return `${Math.round(rounded / 1000)}k`;
  }
  return rounded.toLocaleString('en-US');
}

/**
 * Format compact metric numbers (e.g. 500k, 14.8k)
 */
export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || isNaN(value)) return '0';
  if (value >= 1000000) {
    return `${(value / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (value >= 100000) {
    return `${Math.round(value / 1000)}k`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(value));
}

/**
 * Format body weight: exactly 1 decimal place with unit "74.2 kg"
 */
export function formatWeight(kg: number | null | undefined, locale: string = 'en'): string {
  if (kg === null || kg === undefined || isNaN(kg)) return '-- kg';
  const formatted = formatNumber(kg, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, locale);
  return `${formatted} kg`;
}

/**
 * Format speed in km/h: 1 decimal place e.g. "28.4 km/h"
 */
export function formatSpeed(kmh: number | null | undefined, locale: string = 'en'): string {
  if (kmh === null || kmh === undefined || isNaN(kmh) || kmh <= 0) return '0.0 km/h';
  const formatted = formatNumber(kmh, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, locale);
  return `${formatted} km/h`;
}

/**
 * Formats kilometers to 1 decimal place with locale decimal separator: "6.4 km"
 */
export function formatDistance(km: number, locale: string = 'en'): string {
  if (km === undefined || km === null || isNaN(km)) return '0.0 km';
  try {
    const formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(km);
    return `${formatted} km`;
  } catch {
    return `${km.toFixed(1)} km`;
  }
}

/**
 * Formats pace in min/km into "5:54 /km"
 */
export function formatPace(minPerKm: number): string {
  if (!minPerKm || isNaN(minPerKm) || minPerKm <= 0 || !isFinite(minPerKm)) {
    return '--:-- /km';
  }
  const totalSecs = Math.round(minPerKm * 60);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  const ss = secs < 10 ? `0${secs}` : `${secs}`;
  return `${mins}:${ss} /km`;
}

/**
 * Formats swim pace in seconds per 100m into e.g. "1:45 /100 m"
 */
export function formatSwimPace(totalSecsPer100m: number): string {
  if (!totalSecsPer100m || isNaN(totalSecsPer100m) || totalSecsPer100m <= 0 || !isFinite(totalSecsPer100m)) {
    return '--:-- /100m';
  }
  const totalSecs = Math.round(totalSecsPer100m);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  const ss = secs < 10 ? `0${secs}` : `${secs}`;
  return `${mins}:${ss} /100m`;
}

/**
 * Handles basic pluralization e.g. "1 quest", "2 quests"
 */
export function pluralize(noun: string, count: number, locale: string = 'en'): string {
  const c = Math.round(count);
  if (locale === 'nl') {
    if (noun === 'quest') return `${c} ${c === 1 ? 'quest' : 'quests'}`;
    if (noun === 'workout') return `${c} ${c === 1 ? 'workout' : 'workouts'}`;
    if (noun === 'day') return `${c} ${c === 1 ? 'dag' : 'dagen'}`;
    return `${c} ${noun}${c === 1 ? '' : 's'}`;
  }
  if (locale === 'de') {
    if (noun === 'quest') return `${c} ${c === 1 ? 'Quest' : 'Quests'}`;
    if (noun === 'workout') return `${c} ${c === 1 ? 'Workout' : 'Workouts'}`;
    if (noun === 'day') return `${c} ${c === 1 ? 'Tag' : 'Tage'}`;
    return `${c} ${noun}${c === 1 ? '' : 's'}`;
  }
  if (locale === 'es') {
    if (noun === 'quest') return `${c} ${c === 1 ? 'misión' : 'misiones'}`;
    if (noun === 'workout') return `${c} ${c === 1 ? 'entrenamiento' : 'entrenamientos'}`;
    if (noun === 'day') return `${c} ${c === 1 ? 'día' : 'días'}`;
    return `${c} ${noun}${c === 1 ? '' : 's'}`;
  }
  if (locale === 'fr') {
    if (noun === 'quest') return `${c} ${c === 1 ? 'quête' : 'quêtes'}`;
    if (noun === 'workout') return `${c} ${c === 1 ? 'séance' : 'séances'}`;
    if (noun === 'day') return `${c} ${c === 1 ? 'jour' : 'jours'}`;
    return `${c} ${noun}${c === 1 ? '' : 's'}`;
  }
  if (locale === 'pt') {
    if (noun === 'quest') return `${c} ${c === 1 ? 'missão' : 'missões'}`;
    if (noun === 'workout') return `${c} ${c === 1 ? 'treino' : 'treinos'}`;
    if (noun === 'day') return `${c} ${c === 1 ? 'dia' : 'dias'}`;
    return `${c} ${noun}${c === 1 ? '' : 's'}`;
  }
  // English default
  return `${c} ${noun}${c === 1 ? '' : 's'}`;
}

/** Time per rep and per set when a workout prescribes reps instead of minutes.
 * Shared with server/services/workoutPlanning.js: keep the two identical. */
export const REP_SECONDS = 3;
export const SET_SETUP_SECONDS = 15;

/**
 * Calculates planned workout duration in minutes safely without mistaking
 * distance annotations (like 200m warmup) for minutes.
 */
/** Minutes for a workout known only by its rooka points (no steps): 55 rooka an hour, at least 5. Same as the server's device exports. */
export function minutesFromRooka(points: number): number {
  return Math.max(5, Math.round((points / 55) * 60));
}

/**
 * The minutes a text states for the whole session ("45 min Tempo"), or null. The length of one
 * repeat ("4 × 6 min", "3x10 min") is skipped: it once showed a 57-minute interval session as
 * "6 min". Shared by the app (src/utils/format.ts) and the server (workoutPlanning.js): keep
 * the two identical.
 */
export function statedMinutes(text: unknown): number | null {
  const re = /(\d+\s*[x×*]\s*)?\b(\d+)\s*(?:-|–|\s)?(?:min|mins|minute|minutes)\b/gi;
  for (const m of String(text || '').matchAll(re)) {
    if (!m[1]) return parseInt(m[2], 10);
  }
  return null;
}

export function calculateWorkoutDurationMinutes(workout: any): number {
  if (!workout) return 45;

  // 1. Direct planned duration if provided
  if (typeof workout.duration === 'number' && workout.duration > 0) {
    return Math.round(workout.duration);
  }
  if (typeof workout.duration_minutes === 'number' && workout.duration_minutes > 0) {
    return Math.round(workout.duration_minutes);
  }
  if (typeof workout.duration === 'string') {
    const dMatch = workout.duration.match(/^(\d+)\s*(?:min|mins|minute|minutes)?$/i);
    if (dMatch) return parseInt(dMatch[1], 10);
  }

  // 2. Title matching: e.g. "30-Min EVF & Pull Technique" or "45 min Tempo"
  const title = workout.title || workout.description || '';
  const titleMinutes = statedMinutes(title);
  if (titleMinutes !== null) return titleMinutes;

  // 3. Structured steps calculation (including distance steps e.g. 200m or 1500m swim)
  if (workout.steps_json) {
    try {
      const steps =
        typeof workout.steps_json === 'string' ? JSON.parse(workout.steps_json) : workout.steps_json;
      if (Array.isArray(steps) && steps.length > 0) {
        const sport = String(workout.sport || workout.type || '').toUpperCase();
        // A set takes its reps plus getting into position, re-racking and
        // switching sides. Carries and sled pushes in a strength session get
        // the same setup time.
        const setupMins = SET_SETUP_SECONDS / 60;

        const stepMinutes = (s: any): number => {
          if (!s) return 0;
          if (s.type === 'repeat' && s.iterations && Array.isArray(s.steps)) {
            return s.steps.reduce((sum: number, sub: any) => sum + stepMinutes(sub), 0) * (Number(s.iterations) || 1);
          }
          const cVal = Number(s.condition_value) || 0;
          switch (s.condition_type) {
            case 'time_sec':
              return cVal / 60;
            case 'time':
              // Minutes, unless it clearly holds seconds (domain/stepUnits.ts)
              return timeStepSecondsForFormat(s) / 60;
            case 'reps':
              return cVal > 0 ? (cVal * REP_SECONDS) / 60 + setupMins : 0;
            case 'distance':
              if (sport === 'SWIM') return (cVal / 100) * 1.8;
              if (sport === 'BIKE' || sport === 'RIDE') return (cVal / 1000) * 2;
              return (cVal / 1000) * 5 + (sport === 'STRENGTH' && cVal > 0 ? setupMins : 0); // RUN
            case 'distance_km':
              return sport === 'BIKE' || sport === 'RIDE' ? cVal * 2 : cVal * 5;
          }
          if (Array.isArray(s.steps)) return s.steps.reduce((sum: number, sub: any) => sum + stepMinutes(sub), 0);
          return 0;
        };

        const totalMins = steps.reduce((sum: number, s: any) => sum + stepMinutes(s), 0);
        if (totalMins > 0) return Math.round(totalMins);
      }
    } catch (e) {}
  }

  // 4. Details / notes matching: look for explicit "30 min" or "30 mins", NOT meters like "200m"
  const details = workout.details || workout.notes || '';
  if (details) {
    const detailMinutes = statedMinutes(details);
    if (detailMinutes !== null) return detailMinutes;
  }

  // 5. No steps and no stated minutes: the length the device exports give it (Garmin,
  // TrainerDay, Suunto and Apple Watch all send one open step of this), so the app and the
  // watch show the same session. A flat 45 here once showed "45 min" for an 82-minute run.
  const points = Number(workout.target_rooka ?? workout.rookaPoints) || 0;
  if (points > 0) return minutesFromRooka(points);

  return 45;
}

/**
 * Replaces every YYYY-MM-DD pattern in a text string with localized relative date
 */
export function humanizeIsoDates(text: string, locale: string = 'en'): string {
  if (!text) return '';
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (match) => {
    return formatRelativeDay(match, locale);
  });
}
