/**
 * The one set of training zone colours: chart, step cards, zone buttons and heart-rate zones.
 * Keep them the same as --zone-1..5 in global.css. They are equal in light and dark.
 */
export const ZONE_COLORS: Record<number, string> = {
  1: '#3B82F6', // blue
  2: '#10B981', // green
  3: '#EAB308', // yellow
  4: '#F97316', // orange
  5: '#EF4444', // red
};

/** The colour of a zone; power zones 6 and 7 are above Z5 and share its red. */
export const zoneColor = (zone: number): string => ZONE_COLORS[Math.min(5, Math.max(1, Math.round(zone) || 1))];
