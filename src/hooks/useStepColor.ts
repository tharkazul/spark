import { useMemo } from 'react';
import { zoneColor } from '@/constants/zoneColors';
import type { WorkoutStep } from '@/types/plan';
import { drawnZone, needsOwnZones } from '@/utils/workoutChart';
import { useAthleteZones } from './useAthleteZones';

/** The colour of a step's card: the zone it has in the intensity chart. Null for strength, which has no zones. */
export function useStepColor(step: WorkoutStep, sport: string | undefined, isStrength: boolean): string | null {
  const exact = useMemo(() => needsOwnZones([step]), [step]);
  const zones = useAthleteZones(sport, !isStrength && exact);
  return isStrength ? null : zoneColor(drawnZone(step, zones));
}
