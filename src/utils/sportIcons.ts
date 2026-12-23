import { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import type { ImageSourcePropType } from 'react-native';
import { sportColor } from '../constants/theme';
import { detectSubSport, SubSport } from './disciplineConfig';

export type IoniconsName = ComponentProps<typeof Ionicons>['name'];

export interface SportIconConfig {
  name: string;
  outlineName: string;
  family?: 'Ionicons' | 'FontAwesome5' | 'MaterialCommunityIcons';
  color: string;
  bgColor: string;
  label: string;
}

/**
 * Returns the appropriate icon config based on sport_type and activity name.
 */
export function getSportIconConfig(
  sportType?: string,
  activityName?: string,
  scheme: 'light' | 'dark' = 'light',
): SportIconConfig {
  const sport = (sportType || '').toLowerCase().trim();
  const name = (activityName || '').toLowerCase().trim();
  const combined = `${sport} ${name}`;

  // 1. Cycling / Bike / Ride
  if (
    sport.includes('ride') ||
    sport.includes('bike') ||
    sport.includes('cycl') ||
    sport.includes('virtualride') ||
    sport.includes('gravel') ||
    sport.includes('mtb') ||
    sport.includes('spinning') ||
    sport.includes('handcycle') ||
    sport.includes('velomobile') ||
    name.includes('ride') ||
    name.includes('bike') ||
    name.includes('cycling') ||
    name.includes('spinning')
  ) {
    return {
      name: 'bicycle',
      outlineName: 'bicycle-outline',
      color: sportColor('BIKE', scheme),
      bgColor: 'bg-[#4CAF6D]/15',
      label: 'BIKE',
    };
  }

  // 2. Swim
  if (
    sport.includes('swim') ||
    sport.includes('water') ||
    sport.includes('pool') ||
    name.includes('swim') ||
    name.includes('pool') ||
    name.includes('swimming')
  ) {
    return {
      name: 'water',
      outlineName: 'water-outline',
      family: 'Ionicons',
      color: sportColor('SWIM', scheme),
      bgColor: 'bg-[#2E8FE0]/15',
      label: 'SWIM',
    };
  }

  // 3. Strength / Weight Training / Gym / Lift
  if (
    sport.includes('weighttraining') ||
    sport.includes('weight training') ||
    sport.includes('strength') ||
    sport.includes('barbell') ||
    sport.includes('dumbbell') ||
    sport.includes('gym') ||
    sport.includes('lift') ||
    sport.includes('weight') ||
    name.includes('weight training') ||
    name.includes('weighttraining') ||
    name.includes('weights') ||
    name.includes('strength') ||
    name.includes('workout') && (name.includes('upper') || name.includes('lower') || name.includes('push') || name.includes('pull') || name.includes('leg'))
  ) {
    return {
      name: 'barbell',
      outlineName: 'barbell-outline',
      color: sportColor('STRENGTH', scheme),
      bgColor: 'bg-[#B36AE0]/15',
      label: 'STRENGTH',
    };
  }

  // 4. Pilates / Yoga / Mobility / Flexibility / Core / Stretching
  if (
    sport.includes('pilates') ||
    sport.includes('yoga') ||
    sport.includes('mobility') ||
    sport.includes('stretch') ||
    sport.includes('flexibility') ||
    sport.includes('core') ||
    name.includes('pilates') ||
    name.includes('yoga') ||
    name.includes('mobility') ||
    name.includes('stretch') ||
    name.includes('flexibility') ||
    name.includes('core')
  ) {
    return {
      name: 'body',
      outlineName: 'body-outline',
      color: sportColor('MOBILITY', scheme),
      bgColor: 'bg-[#2EBFAF]/15',
      label: 'MOBILITY',
    };
  }

  // 5. Walk / Hiking
  if (
    sport.includes('hike') ||
    sport.includes('hiking') ||
    sport.includes('walk') ||
    sport.includes('walking') ||
    name.includes('hike') ||
    name.includes('hiking') ||
    name.includes('walk')
  ) {
    return {
      name: 'footsteps',
      outlineName: 'footsteps-outline',
      color: sportColor('WALK', scheme),
      bgColor: 'bg-[#8FA82E]/15',
      label: 'WALK',
    };
  }

  // 6. Running / Run / Jog / Treadmill / Track
  if (
    sport.includes('run') ||
    sport.includes('jog') ||
    sport.includes('trailrun') ||
    sport.includes('virtualrun') ||
    sport.includes('treadmill') ||
    sport.includes('track') ||
    name.includes('run') ||
    name.includes('jog') ||
    name.includes('5k') ||
    name.includes('10k') ||
    name.includes('marathon') ||
    name.includes('treadmill') ||
    name.includes('tempo') ||
    name.includes('intervals')
  ) {
    return {
      name: 'run',
      outlineName: 'run-fast',
      family: 'MaterialCommunityIcons',
      color: sportColor('RUN', scheme),
      bgColor: 'bg-[#D9A62E]/15',
      label: 'RUN',
    };
  }

  // 7. Rowing / Water sports / Kayak / Canoe / SUP / Surfing
  if (
    sport.includes('row') ||
    sport.includes('kayak') ||
    sport.includes('canoe') ||
    sport.includes('surf') ||
    sport.includes('standuppaddling') ||
    sport.includes('sup') ||
    sport.includes('paddle') ||
    sport.includes('sail') ||
    name.includes('rowing') ||
    name.includes('kayak') ||
    name.includes('canoe') ||
    name.includes('surf') ||
    name.includes('paddle') ||
    name.includes('sup')
  ) {
    return {
      name: 'boat',
      outlineName: 'boat-outline',
      color: sportColor('ROWING', scheme),
      bgColor: 'bg-[#0284C7]/15',
      label: 'ROWING',
    };
  }

  // 8. Winter sports / Ski / Snowboard / Skate
  if (
    sport.includes('ski') ||
    sport.includes('snowboard') ||
    sport.includes('skate') ||
    sport.includes('snowshoe') ||
    sport.includes('ice') ||
    name.includes('ski') ||
    name.includes('snowboard') ||
    name.includes('skating') ||
    name.includes('ice skate')
  ) {
    return {
      name: 'snow',
      outlineName: 'snow-outline',
      color: sportColor('WINTER', scheme),
      bgColor: 'bg-[#38BDF8]/15',
      label: 'WINTER',
    };
  }

  // 9. Racquet sports / Tennis / Badminton / Pickleball / Squash / Padel
  if (
    sport.includes('tennis') ||
    sport.includes('pickleball') ||
    sport.includes('badminton') ||
    sport.includes('squash') ||
    sport.includes('racquet') ||
    sport.includes('padel') ||
    sport.includes('tabletennis') ||
    name.includes('tennis') ||
    name.includes('pickleball') ||
    name.includes('badminton') ||
    name.includes('squash') ||
    name.includes('padel') ||
    name.includes('ping pong') ||
    name.includes('table tennis')
  ) {
    return {
      name: 'tennisball',
      outlineName: 'tennisball-outline',
      color: sportColor('RACQUET', scheme),
      bgColor: 'bg-[#84CC16]/15',
      label: 'RACQUET',
    };
  }

  // 10. Ball Sports
  if (sport.includes('soccer') || sport.includes('football') || name.includes('soccer') || name.includes('football')) {
    return {
      name: 'football',
      outlineName: 'football-outline',
      color: sportColor('SOCCER', scheme),
      bgColor: 'bg-[#10B981]/15',
      label: 'SOCCER',
    };
  }

  if (sport.includes('basketball') || name.includes('basketball')) {
    return {
      name: 'basketball',
      outlineName: 'basketball-outline',
      color: sportColor('BASKETBALL', scheme),
      bgColor: 'bg-theme-accent/15',
      label: 'BASKETBALL',
    };
  }

  if (sport.includes('golf') || name.includes('golf')) {
    return {
      name: 'golf',
      outlineName: 'golf-outline',
      color: sportColor('GOLF', scheme),
      bgColor: 'bg-[#22C55E]/15',
      label: 'GOLF',
    };
  }

  // 11. Combat / Boxing / Martial Arts
  if (
    sport.includes('box') ||
    sport.includes('fight') ||
    sport.includes('martial') ||
    sport.includes('mma') ||
    sport.includes('kickbox') ||
    name.includes('boxing') ||
    name.includes('kickbox') ||
    name.includes('mma')
  ) {
    return {
      name: 'shield',
      outlineName: 'shield-outline',
      color: sportColor('COMBAT', scheme),
      bgColor: 'bg-[#EF4444]/15',
      label: 'COMBAT',
    };
  }

  // 12. HIIT / Crossfit / General Workout / Other Fitness
  if (
    sport.includes('hiit') ||
    sport.includes('crossfit') ||
    sport.includes('cardio') ||
    sport.includes('circuit') ||
    sport.includes('fitness') ||
    name.includes('hiit') ||
    name.includes('crossfit') ||
    name.includes('cardio') ||
    name.includes('circuit') ||
    name.includes('tabata') ||
    name.includes('bootcamp')
  ) {
    return {
      name: 'fitness',
      outlineName: 'fitness-outline',
      color: sportColor('FITNESS', scheme),
      bgColor: 'bg-[#F43F5E]/15',
      label: 'FITNESS',
    };
  }

  // Fallback default
  return {
    name: 'fitness',
    outlineName: 'fitness-outline',
    color: sportColor('DEFAULT', scheme),
    bgColor: 'bg-theme-accent/15',
    label: sportType ? sportType.toUpperCase() : 'WORKOUT',
  };
}

/**
 * Returns the outline icon name for a given sport type and activity name.
 */
export function getSportOutlineIcon(sportType?: string, activityName?: string): IoniconsName {
  return getSportIconConfig(sportType, activityName).outlineName as IoniconsName;
}

/**
 * Returns the filled icon name for a given sport type and activity name.
 */
export function getSportFilledIcon(sportType?: string, activityName?: string): IoniconsName {
  return getSportIconConfig(sportType, activityName).name as IoniconsName;
}

export type ArtScheme = 'light' | 'dark';

/**
 * The designer's sport art (assets/images/placeholders): `<sport>-placeholder.webp` in dark
 * mode, `light-<sport>-placeholder.webp` in light mode. These are 1600x800 WebP made from the
 * designer's 2700x1350 PNGs of the same name, which are the source and are not bundled. To change
 * a sport's art, replace its PNG and make the WebP again at that size. The requires stay static so
 * Metro bundles every image. DEFAULT is for sports without their own art; REST is for rest days
 * (`restday-placeholder`), see getRestArt.
 */
const SPORT_ART: Record<ArtScheme, Record<string, ImageSourcePropType>> = {
  dark: {
    BIKE: require('../../assets/images/placeholders/bike-placeholder.webp'),
    SWIM: require('../../assets/images/placeholders/swim-placeholder.webp'),
    STRENGTH: require('../../assets/images/placeholders/strength-placeholder.webp'),
    MOBILITY: require('../../assets/images/placeholders/mobility-placeholder.webp'),
    WALK: require('../../assets/images/placeholders/walk-placeholder.webp'),
    HIKE: require('../../assets/images/placeholders/hike-placeholder.webp'),
    RUN: require('../../assets/images/placeholders/run-placeholder.webp'),
    ROWING: require('../../assets/images/placeholders/rowing-placeholder.webp'),
    WINTER: require('../../assets/images/placeholders/winter-placeholder.webp'),
    RACQUET: require('../../assets/images/placeholders/racquet-placeholder.webp'),
    SOCCER: require('../../assets/images/placeholders/soccer-placeholder.webp'),
    BASKETBALL: require('../../assets/images/placeholders/basketball-placeholder.webp'),
    GOLF: require('../../assets/images/placeholders/golf-placeholder.webp'),
    COMBAT: require('../../assets/images/placeholders/combat-placeholder.webp'),
    FITNESS: require('../../assets/images/placeholders/fitness-placeholder.webp'),
    DEFAULT: require('../../assets/images/placeholders/default-placeholder.webp'),
    REST: require('../../assets/images/placeholders/restday-placeholder.webp'),
  },
  light: {
    BIKE: require('../../assets/images/placeholders/light-bike-placeholder.webp'),
    SWIM: require('../../assets/images/placeholders/light-swim-placeholder.webp'),
    STRENGTH: require('../../assets/images/placeholders/light-strength-placeholder.webp'),
    MOBILITY: require('../../assets/images/placeholders/light-mobility-placeholder.webp'),
    WALK: require('../../assets/images/placeholders/light-walk-placeholder.webp'),
    HIKE: require('../../assets/images/placeholders/light-hike-placeholder.webp'),
    RUN: require('../../assets/images/placeholders/light-run-placeholder.webp'),
    ROWING: require('../../assets/images/placeholders/light-rowing-placeholder.webp'),
    WINTER: require('../../assets/images/placeholders/light-winter-placeholder.webp'),
    RACQUET: require('../../assets/images/placeholders/light-racquet-placeholder.webp'),
    SOCCER: require('../../assets/images/placeholders/light-soccer-placeholder.webp'),
    BASKETBALL: require('../../assets/images/placeholders/light-basketball-placeholder.webp'),
    GOLF: require('../../assets/images/placeholders/light-golf-placeholder.webp'),
    COMBAT: require('../../assets/images/placeholders/light-combat-placeholder.webp'),
    FITNESS: require('../../assets/images/placeholders/light-fitness-placeholder.webp'),
    DEFAULT: require('../../assets/images/placeholders/light-default-placeholder.webp'),
    REST: require('../../assets/images/placeholders/light-restday-placeholder.webp'),
  },
};

/**
 * Where to crop the 2:1 sport art when its frame is narrower (a square thumbnail) or
 * wider (a banner): the subject sits right of centre and in the upper half, so the crop
 * keeps the point 70% across and 35% down in place. Pass as expo-image's contentPosition.
 */
export const SPORT_ART_FOCUS = { left: '70%', top: '35%' } as const;

/** The rest-day art: the Today card and the Week list on a day without sessions. */
export function getRestArt(scheme: ArtScheme): ImageSourcePropType {
  return SPORT_ART[scheme].REST;
}

/** Ball and racket sports are planned as a run; the ones without their own art get DEFAULT, not the runner. */
const SUB_SPORT_ART: Record<SubSport, string> = {
  TENNIS: 'RACQUET',
  PADEL: 'RACQUET',
  FOOTBALL: 'SOCCER',
  BASKETBALL: 'BASKETBALL',
  GOLF: 'GOLF',
  HOCKEY: 'DEFAULT',
  VOLLEYBALL: 'DEFAULT',
  RUGBY: 'DEFAULT',
};

/**
 * The art for a sport in the app's light or dark mode: the Today card's background and the
 * activity detail when there is no route. A ball or racket sport comes from the title, as on
 * the week strip ("Tennis training", planned as a run). Hikes have their own art, though their
 * icon and label are WALK's.
 */
export function getSportArt(sportType: string | undefined, activityName: string | undefined, scheme: ArtScheme): ImageSourcePropType {
  const sub = detectSubSport(sportType, activityName);
  if (sub) return SPORT_ART[scheme][SUB_SPORT_ART[sub]];
  const { label } = getSportIconConfig(sportType, activityName);
  const key = label === 'WALK' && /hik/i.test(`${sportType || ''} ${activityName || ''}`) ? 'HIKE' : label;
  const art = SPORT_ART[scheme];
  return art[key] ?? art.DEFAULT;
}
