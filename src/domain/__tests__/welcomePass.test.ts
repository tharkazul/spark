import assert from 'assert';
import {
  getAmsterdamDateString,
  isDay1WelcomePassActive,
  parseSignupAmsterdamDay,
} from '../../utils/welcomePass';
import { en } from '../../locales/en';
import { nl } from '../../locales/nl';
import { de } from '../../locales/de';
import { es } from '../../locales/es';
import { fr } from '../../locales/fr';
import { pt } from '../../locales/pt';

console.log('🎟️ Running ROO-8 & ROO-9 Welcome Pass & Membership Comparison tests...\n');

// 1. Europe/Amsterdam date parsing across SQLite UTC, ISO UTC, and date-only strings
{
  assert.strictEqual(parseSignupAmsterdamDay('2026-12-16'), '2026-12-16');
  assert.strictEqual(parseSignupAmsterdamDay('2026-12-16 08:30:00'), '2026-12-16');
  // 23:30 UTC in winter (CET = UTC+1) is already 00:30 next calendar day in Amsterdam
  assert.strictEqual(parseSignupAmsterdamDay('2026-12-15T23:30:00.000Z'), '2026-12-16');
  assert.strictEqual(parseSignupAmsterdamDay(''), null);
  assert.strictEqual(parseSignupAmsterdamDay(null), null);
  console.log('  ✅ 1. Signup timestamps resolve to Europe/Amsterdam calendar days');
}

// 2. Day-1 Welcome Pass activates ONLY for free users on their signup day, and expires at midnight
{
  const day1Afternoon = new Date('2026-12-16T14:00:00.000Z');
  const day2Morning = new Date('2026-12-17T07:00:00.000Z');

  assert.strictEqual(getAmsterdamDateString(day1Afternoon), '2026-12-16');
  assert.strictEqual(
    isDay1WelcomePassActive({
      subscriptionTier: 'free',
      rookaStartDate: '2026-12-16 09:15:00',
      dailyTokenLimit: 50000,
      now: day1Afternoon,
    }),
    true,
  );
  // Crosses midnight into Day 2 -> Welcome Pass ends immediately even if cached isFirstDay was true
  assert.strictEqual(
    isDay1WelcomePassActive({
      subscriptionTier: 'free',
      isFirstDay: true,
      rookaStartDate: '2026-12-16 09:15:00',
      dailyTokenLimit: 50000,
      now: day2Morning,
    }),
    false,
  );
  // Paid and admin tiers never display the free Day-1 Welcome Pass
  for (const tier of ['rooka_plus', 'subscription', 'premium', 'admin']) {
    assert.strictEqual(
      isDay1WelcomePassActive({
        subscriptionTier: tier,
        isFirstDay: true,
        rookaStartDate: '2026-12-16 09:15:00',
        dailyTokenLimit: 50000,
        now: day1Afternoon,
      }),
      false,
      `${tier} must not show free Welcome Pass`,
    );
  }
  console.log('  ✅ 2. Day-1 Welcome Pass shows on Day 1 for free users only and expires at midnight');
}

// 3. Backward-compatible fallback when OTA runs against an older server payload
{
  assert.strictEqual(
    isDay1WelcomePassActive({
      subscriptionTier: 'free',
      dailyTokenLimit: 50000,
    }),
    true,
  );
  assert.strictEqual(
    isDay1WelcomePassActive({
      subscriptionTier: 'free',
      dailyTokenLimit: 5000,
    }),
    false,
  );
  console.log('  ✅ 3. OTA fallback detects Day-1 50k pass and Day-2+ 5k cap cleanly');
}

// 4. All 6 locales include complete ROO-8 & ROO-9 copy with ZERO mention of free trial or Premium Custom Coach
{
  const locales = { en, nl, de, es, fr, pt };
  const forbiddenRe = /\b(free trial|trial|proefperiode|probezeit|gratis testen|prueba gratuita|essai gratuit|per[ií]odo experimental|custom coach|premium)\b/i;

  for (const [code, dict] of Object.entries(locales)) {
    const m = dict.membership;
    assert.ok(m, `${code}: missing membership namespace`);
    for (const [k, val] of Object.entries(m)) {
      assert.ok(typeof val === 'string' && val.trim().length > 0, `${code}.membership.${k} must be non-empty`);
      assert.ok(!forbiddenRe.test(val), `${code}.membership.${k} contains forbidden trial/Premium wording: "${val}"`);
    }
    assert.ok(
      !forbiddenRe.test(dict.coach.outOfMessagesFree),
      `${code}.coach.outOfMessagesFree contains forbidden trial/Premium wording`,
    );
  }
  console.log('  ✅ 4. All 6 locales (en, nl, de, es, fr, pt) carry complete copy with zero trial or Premium mentions');
}

console.log('\n🎉 All ROO-8 & ROO-9 tests passed!');
