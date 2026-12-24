import { I18nManager, Platform, Settings } from 'react-native';

import { Language, pickLanguage } from '../locales/i18n';

/**
 * The phone's own language, or English when rooka doesn't speak it. Read through
 * React Native itself, so it needs no extra native module.
 */
export function deviceLanguage(): Language {
  try {
    if (Platform.OS === 'ios') {
      // The languages from iOS Settings, in the athlete's order
      const languages = Settings.get('AppleLanguages');
      return pickLanguage(Array.isArray(languages) ? languages : [languages]) ?? 'en';
    }
    if (Platform.OS === 'android') {
      return pickLanguage([I18nManager.getConstants().localeIdentifier]) ?? 'en';
    }
    return pickLanguage(typeof navigator === 'undefined' ? [] : [...(navigator.languages ?? []), navigator.language]) ?? 'en';
  } catch {
    return 'en';
  }
}
