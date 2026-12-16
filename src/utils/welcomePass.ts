/**
 * Day-1 Full-Access Welcome Pass helper (ROO-8).
 *
 * Free athletes receive the full rooka+ daily coach allowance (50,000 tokens = 10x
 * the standard 5,000 daily free allowance) on the Europe/Amsterdam calendar day
 * they sign up (`server/services/utils.js`: `FIRST_DAY_TOKEN_LIMIT = 50000`).
 */

export const FREE_DAILY_TOKEN_LIMIT = 5000;
export const WELCOME_PASS_TOKEN_LIMIT = 50000;
export const WELCOME_PASS_MULTIPLIER = 10;

export function getAmsterdamDateString(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Amsterdam',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (_) {
    // Fallback to UTC YYYY-MM-DD if Intl timeZone is unavailable
  }
  return date.toISOString().slice(0, 10);
}

export function parseSignupAmsterdamDay(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const normalized = trimmed.replace(' ', 'T');
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return getAmsterdamDateString(parsed);
}

export function isPaidOrAdminTier(tier?: string | null): boolean {
  return ['rooka_plus', 'subscription', 'premium', 'admin'].includes(String(tier || 'free'));
}

export interface WelcomePassCheckInput {
  subscriptionTier?: string | null;
  isFirstDay?: boolean | null;
  rookaStartDate?: string | null;
  dailyTokenLimit?: number | null;
  now?: Date;
}

/**
 * Determines whether the free athlete is currently on their Day-1 Full-Access Welcome Pass.
 *
 * Priority order:
 * 1. Paid / admin athletes never see the free Welcome Pass framing (they have full access daily).
 * 2. When `rookaStartDate` is available, compare its Europe/Amsterdam calendar day against `now`
 *    so crossing midnight immediately transitions out of Day 1 even before refetching settings.
 * 3. Else when `isFirstDay` boolean is provided by `/api/user/settings` or `tokenUsage`, trust it.
 * 4. Else (OTA running before server restart) detect Day-1 pass via `dailyTokenLimit >= 50000` on free tier.
 */
export function isDay1WelcomePassActive(input: WelcomePassCheckInput): boolean {
  if (isPaidOrAdminTier(input.subscriptionTier)) return false;

  const signupDay = parseSignupAmsterdamDay(input.rookaStartDate);
  if (signupDay) {
    return signupDay === getAmsterdamDateString(input.now ?? new Date());
  }

  if (typeof input.isFirstDay === 'boolean') {
    return input.isFirstDay;
  }

  return typeof input.dailyTokenLimit === 'number' && input.dailyTokenLimit >= WELCOME_PASS_TOKEN_LIMIT;
}
