import { useEffect, useState } from 'react';
import { zonesApi } from '@/services/apiServices';
import type { PowerZone } from '@/utils/workoutChart';

const pending = new Map<string, Promise<PowerZone[] | null>>();

/** The sport's power zones. Cards that ask at the same moment share one request. */
function loadPowerZones(sport: string): Promise<PowerZone[] | null> {
  const running = pending.get(sport);
  if (running) return running;
  const request = zonesApi
    .get(sport)
    .then((res) => res.powerZones)
    .catch(() => null)
    .finally(() => pending.delete(sport));
  pending.set(sport, request);
  return request;
}

/** The athlete's own power zones, only fetched when `enabled`. Null while loading or without any. */
export function usePowerZones(sport: string | undefined, enabled: boolean): PowerZone[] | null {
  const [zones, setZones] = useState<PowerZone[] | null>(null);
  const kind = String(sport || '').toUpperCase();
  // The names the zone tables are saved under.
  const key = kind === 'BIKE' || kind === 'RIDE' ? 'Bike' : kind === 'RUN' ? 'Run' : kind === 'SWIM' ? 'Swim' : 'default';

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadPowerZones(key).then((z) => {
      if (alive) setZones(z);
    });
    return () => {
      alive = false;
    };
  }, [key, enabled]);

  return enabled ? zones : null;
}
