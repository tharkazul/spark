/** Ages the heart-rate zones (220 - age) can be built from. Same limits as server/services/zones.js. */
export const AGE_MIN = 10;
export const AGE_MAX = 100;

/** Birth years to choose from, oldest first. */
export function birthYears(thisYear = new Date().getFullYear()): number[] {
  return Array.from({ length: AGE_MAX - AGE_MIN + 1 }, (_, i) => thisYear - AGE_MAX + i);
}

/** Only the year is asked, so the age goes up every 1 January. */
export function dateOfBirthFromYear(year: number): string {
  return `${year}-01-01`;
}

export function maxHrFromBirthYear(year: number, thisYear = new Date().getFullYear()): number {
  return 220 - (thisYear - year);
}
