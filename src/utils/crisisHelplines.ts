/**
 * The helpline to offer in the crisis pop-up. Picked by where the phone is (its
 * time zone), not by app language: numbers like 113, 024 or 3114 only work
 * inside their own country. Numbers checked December 2026.
 */
export interface CrisisHelpline {
  /** The line's own name, never translated. */
  name: string;
  /** As people write it. */
  number: string;
  /** Emergency number in the same country. */
  emergency: string;
}

/** Lists helplines for every country. Offered where we have no number ourselves. */
export const HELPLINE_DIRECTORY_URL = 'https://findahelpline.com';

const HELPLINES = {
  NL: { name: '113 Zelfmoordpreventie', number: '113', emergency: '112' },
  BE: { name: 'Zelfmoordlijn', number: '1813', emergency: '112' },
  BE_FR: { name: 'Centre de Prévention du Suicide', number: '0800 32 123', emergency: '112' },
  DE: { name: 'TelefonSeelsorge', number: '0800 111 0 111', emergency: '112' },
  AT: { name: 'Telefonseelsorge', number: '142', emergency: '112' },
  CH: { name: 'Die Dargebotene Hand / La Main Tendue', number: '143', emergency: '112' },
  FR: { name: 'Numéro national de prévention du suicide', number: '3114', emergency: '112' },
  ES: { name: 'Línea 024', number: '024', emergency: '112' },
  PT: { name: 'Linha Nacional de Prevenção do Suicídio', number: '1411', emergency: '112' },
  GB: { name: 'Samaritans', number: '116 123', emergency: '999' },
  IE: { name: 'Samaritans', number: '116 123', emergency: '112' },
  US_CA: { name: '988 Lifeline', number: '988', emergency: '911' },
  AU: { name: 'Lifeline', number: '13 11 14', emergency: '000' },
  BR: { name: 'CVV', number: '188', emergency: '192' },
} satisfies Record<string, CrisisHelpline>;

const ZONES: Record<keyof typeof HELPLINES, string[]> = {
  NL: ['Europe/Amsterdam'],
  BE: ['Europe/Brussels'],
  BE_FR: [],
  DE: ['Europe/Berlin', 'Europe/Busingen'],
  AT: ['Europe/Vienna'],
  CH: ['Europe/Zurich'],
  FR: ['Europe/Paris'],
  ES: ['Europe/Madrid', 'Atlantic/Canary', 'Africa/Ceuta'],
  PT: ['Europe/Lisbon', 'Atlantic/Madeira', 'Atlantic/Azores'],
  GB: ['Europe/London', 'Europe/Belfast'],
  IE: ['Europe/Dublin'],
  US_CA: [
    'America/New_York', 'America/Detroit', 'America/Chicago', 'America/Denver', 'America/Boise', 'America/Phoenix',
    'America/Los_Angeles', 'America/Anchorage', 'America/Juneau', 'Pacific/Honolulu',
    'America/Toronto', 'America/Montreal', 'America/Winnipeg', 'America/Regina', 'America/Edmonton',
    'America/Vancouver', 'America/Halifax', 'America/Moncton', 'America/St_Johns',
  ],
  AU: [
    'Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Perth', 'Australia/Adelaide',
    'Australia/Hobart', 'Australia/Darwin', 'Australia/Canberra',
  ],
  BR: [
    'America/Sao_Paulo', 'America/Bahia', 'America/Fortaleza', 'America/Recife', 'America/Manaus', 'America/Belem',
    'America/Cuiaba', 'America/Campo_Grande', 'America/Maceio', 'America/Porto_Velho', 'America/Rio_Branco',
  ],
};

export function phoneTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** The helpline for this time zone, or null where we don't have one. */
export function getCrisisHelpline(timeZone: string | undefined, language: string): CrisisHelpline | null {
  if (!timeZone) return null;
  if (/^America\/(?:Indiana|Kentucky|North_Dakota)\//.test(timeZone)) return HELPLINES.US_CA;
  const country = (Object.keys(ZONES) as (keyof typeof HELPLINES)[]).find((c) => ZONES[c].includes(timeZone));
  if (!country) return null;
  if (country === 'BE' && language.startsWith('fr')) return HELPLINES.BE_FR;
  return HELPLINES[country];
}

export function telUrl(number: string): string {
  return `tel:${number.replace(/\s+/g, '')}`;
}
