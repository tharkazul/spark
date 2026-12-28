/**
 * Where a workout's data comes from, for under its title: "Garmin Forerunner 965", "Wahoo", or
 * both when two sources were merged. The server builds the names; null when there are none.
 */
export function sourceAttribution(
  activity: { garmin_attribution?: string | null; wahoo_attribution?: string | null } | null | undefined
): string | null {
  return [activity?.garmin_attribution, activity?.wahoo_attribution].filter(Boolean).join(' · ') || null;
}
