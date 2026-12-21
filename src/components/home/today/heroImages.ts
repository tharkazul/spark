import type { ImageSourcePropType } from 'react-native';

import { ArtScheme, getRestArt, getSportArt } from '../../../utils/sportIcons';

/**
 * Background art for the Today screen's "Next up" card: the designer's sport art in
 * assets/images/placeholders, light or dark with the app, the same images the activity
 * detail shows (see SPORT_ART in utils/sportIcons for how to change one).
 */
export function heroImageFor(sport: string | undefined, title: string | undefined, scheme: ArtScheme): ImageSourcePropType {
  return getSportArt(sport, title, scheme);
}

/** The Today card's art on a rest day. */
export function restHeroImage(scheme: ArtScheme): ImageSourcePropType {
  return getRestArt(scheme);
}
