import type { ImageSourcePropType } from 'react-native';

import { normalizeSportType } from '../../../utils/disciplineConfig';

/**
 * Background art for the Today screen's "Next up" card, per sport.
 *
 * To add a sport: drop a WebP (about 1536x768, under ~250 KB) in assets/images/hero/
 * and add one line below. Each image ships with the JS bundle, so it goes out with an
 * OTA update (eas update) and needs no store build, but every user downloads it once.
 * Sports without an image get the card's sport-tinted gradient and glyph instead.
 */
const HERO_IMAGES: Record<string, ImageSourcePropType> = {
  BIKE: require('../../../../assets/images/hero/bike.webp'),
  RIDE: require('../../../../assets/images/hero/bike.webp'),
};

export function heroImageFor(sport?: string): ImageSourcePropType | null {
  return HERO_IMAGES[normalizeSportType(sport)] ?? null;
}
