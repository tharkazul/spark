import type { ImageSourcePropType } from 'react-native';

import { ArtScheme, getSportArt } from '../../../utils/sportIcons';

/**
 * Background art for the Today screen's "Next up" card: the designer's sport art in
 * assets/images/placeholders, light or dark with the app, the same images the activity
 * detail shows (see SPORT_ART in utils/sportIcons for how to change one). Rest days have no
 * session and keep the card's night glyph.
 */
export function heroImageFor(sport: string | undefined, title: string | undefined, scheme: ArtScheme): ImageSourcePropType {
  return getSportArt(sport, title, scheme);
}
