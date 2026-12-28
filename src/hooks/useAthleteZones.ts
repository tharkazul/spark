import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { useUser } from '@/context/UserStore';
import { zonesApi, ZonesResponse } from '@/services/apiServices';

const pending = new Map<string, Promise<ZonesResponse | null>>();
/** The last answer per athlete and sport, so a card that opens again has its ranges at once. */
const known = new Map<string, ZonesResponse>();

/** The names the zone tables are saved under. */
export function zoneSportKey(sport?: string): string {
  const kind = String(sport || '').toUpperCase();
  return kind === 'BIKE' || kind === 'RIDE' ? 'Bike' : kind === 'RUN' ? 'Run' : kind === 'SWIM' ? 'Swim' : 'default';
}

/** Cards that ask at the same moment share one request. A failed one leaves the saved copy in use. */
function loadZones(cacheKey: string, sport: string): Promise<ZonesResponse | null> {
  const running = pending.get(cacheKey);
  if (running) return running;
  const request = zonesApi
    .get(sport)
    .then((res) => {
      known.set(cacheKey, res);
      AsyncStorage.setItem(cacheKey, JSON.stringify(res)).catch(() => {});
      return res;
    })
    .catch(() => null)
    .finally(() => pending.delete(cacheKey));
  pending.set(cacheKey, request);
  return request;
}

/**
 * The athlete's own zones for a sport, only fetched when `enabled`. The last answer is kept on
 * the phone, so the ranges also show without a connection. Null while loading or without any.
 */
export function useAthleteZones(sport: string | undefined, enabled: boolean): ZonesResponse | null {
  const { user } = useUser();
  const sportKey = zoneSportKey(sport);
  const cacheKey = user?.id ? `@rooka_zones_v1_${user.id}_${sportKey}` : null;
  // Kept with its key, so one sport's ranges never show under another.
  const [loaded, setLoaded] = useState<{ key: string; zones: ZonesResponse } | null>(null);

  useEffect(() => {
    if (!enabled || !cacheKey) return;
    let alive = true;
    let fresh = false;
    const show = (zones: ZonesResponse | null) => {
      if (alive && zones) setLoaded({ key: cacheKey, zones });
    };
    if (!known.has(cacheKey)) {
      AsyncStorage.getItem(cacheKey)
        .then((raw) => {
          if (raw && !fresh) show(JSON.parse(raw));
        })
        .catch(() => {});
    }
    loadZones(cacheKey, sportKey).then((zones) => {
      fresh = Boolean(zones);
      show(zones);
    });
    return () => {
      alive = false;
    };
  }, [cacheKey, sportKey, enabled]);

  if (!enabled || !cacheKey) return null;
  return loaded?.key === cacheKey ? loaded.zones : known.get(cacheKey) ?? null;
}
