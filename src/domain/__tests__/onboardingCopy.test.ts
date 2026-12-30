import assert from 'assert';
import { dictionaries, pickLanguage, SUPPORTED_LANGUAGES } from '../../locales/i18n';

// Leon and Elyanna have their own version of the scripted onboarding lines; the
// plain key is Benjamin's. A missing one would show up as Benjamin's or English.
const LINES = ['genderPrompt', 'availabilityPrompt', 'contextPrompt', 'goalPrompt', 'currentTrainingPrompt', 'planPrompt', 'notificationsPrompt'];
for (const language of SUPPORTED_LANGUAGES) {
  const { onboarding, auth, seasonPlan } = dictionaries[language];
  for (const line of LINES) {
    const versions = ['', 'Leon', 'Elyanna'].map((coach) => onboarding[line + coach]);
    assert.ok(versions.every((v) => typeof v === 'string' && v.length > 0), `${language}: ${line} is missing for a coach`);
    assert.strictEqual(new Set(versions).size, 3, `${language}: ${line} is the same for two coaches`);
  }
  assert.ok(onboarding.welcomeMessage.includes('{coach}'), `${language}: the welcome doesn't name the coach`);
  assert.ok(onboarding.languageContinueBtn, `${language}: no continue button for the language step`);
  assert.strictEqual(auth.subtitle, seasonPlan.aiEnduranceCoach, `${language}: two different taglines`);
}
// The phone's language: iOS gives "nl-NL", Android "pt_BR"; the first one rooka speaks wins
assert.strictEqual(pickLanguage(['nl-NL', 'en-GB']), 'nl');
assert.strictEqual(pickLanguage(['zh-Hans-NL', 'de-AT', 'en-GB']), 'de');
assert.strictEqual(pickLanguage(['pt_BR']), 'pt');
assert.strictEqual(pickLanguage(['sv-SE']), null);
assert.strictEqual(pickLanguage([undefined, '']), null);

console.log('✅ Onboarding lines exist for every coach in every language');
