import type { ImageSourcePropType } from 'react-native';

import { getSportArt } from '../../../utils/sportIcons';

/**
 * Background art for the Today screen's "Next up" card: the designer's sport art in
 * assets/images/placeholders, the same images the activity detail shows, so the card adds
 * nothing to the download. To change a sport's art, replace its placeholder PNG there.
 * Rest days have no session and keep the card's night glyph.
 */
export function heroImageFor(sport?: string, title?: string): ImageSourcePropType {
  return getSportArt(sport, title);
}
