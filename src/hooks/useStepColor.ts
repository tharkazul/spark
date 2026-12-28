import { useMemo } from 'react';
import { zoneColor } from '@/constants/zoneColors';
import type { WorkoutStep } from '@/types/plan';
import { drawnZone, needsPowerZones } from '@/utils/workoutChart';
import { useAthleteZones } from './useAthleteZones';

/** The colour of a step's card: the zone it has in the intensity chart. Null for strength, which has no zones. */
export function useStepColor(step: WorkoutStep, sport: string | undefined, isStrength: boolean): string | null {
  const exactPower = useMemo(() => needsPowerZones([step]), [step]);
  const powerZones = useAthleteZones(sport, !isStrength && exactPower)?.powerZones;
  return isStrength ? null : zoneColor(drawnZone(step, powerZones));
}
