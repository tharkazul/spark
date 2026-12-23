/** Ages the heart-rate zones (220 - age) can be built from. Same limits as server/services/zones.js. */
export const AGE_MIN = 10;
export const AGE_MAX = 100;

export function isUsableAge(age: string | number | null | undefined): boolean {
  const n = Number(age);
  return Number.isInteger(n) && n >= AGE_MIN && n <= AGE_MAX;
}
