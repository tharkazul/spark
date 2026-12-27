import { File, Paths } from 'expo-file-system';

import { getAuthToken } from '../services/apiClient';
import { resolveChatImageUrl } from './avatarUtils';

const MIME_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const UTIS: Record<string, string> = { png: 'public.png', jpg: 'public.jpeg', jpeg: 'public.jpeg', webp: 'org.webmproject.webp' };

/**
 * Opens the phone's share sheet with an image from the coach chat. The image is downloaded first:
 * its address only works for the athlete it belongs to, so sharing the link would be useless.
 */
export async function shareChatImage(image: string): Promise<void> {
  const token = getAuthToken();
  let uri = resolveChatImageUrl(image, token);
  const extension = /\.(png|jpe?g|webp)(?:$|[?#])/i.exec(uri)?.[1].toLowerCase() ?? 'jpg';

  if (/^https?:/.test(uri)) {
    // One name for every image: what is shared is called "rooka", and the cache holds one copy.
    const file = await File.downloadFileAsync(uri, new File(Paths.cache, `rooka.${extension}`), {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      idempotent: true,
    });
    uri = file.uri;
  }

  // Loaded here, like csvExport.ts: a build without the module still opens the chat.
  const Sharing = require('expo-sharing');
  await Sharing.shareAsync(uri, { mimeType: MIME_TYPES[extension], UTI: UTIS[extension] });
}
