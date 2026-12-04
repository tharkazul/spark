# New build wishlist

Features that **can't ship as an OTA**, collected here so they go out together in one store release instead of one build each. Anything JS-only goes out with `eas update --channel production` as usual and doesn't belong on this list.

**Target release:** 1.2.0 (no date yet). Build and submit with [STORE_SUBMISSION_CHECKLIST.md](STORE_SUBMISSION_CHECKLIST.md).

## Does it need a new build?

It does when any of these change:

- A package with native code is added or upgraded (most `expo-*` modules, anything with an `ios/` or `android/` folder or a config plugin).
- A permission or its text (`infoPlist`, Android permissions, a plugin's `...Permission` option in `app.json`).
- Entitlements, capabilities, app icons, the splash screen, or the Expo SDK version.

`runtimeVersion` follows `appVersion`, so the new build gets a new version (1.2.0). OTAs built after it only reach phones on 1.2.0, while 1.1.x keeps the OTAs made for 1.1.x. JS fixes for both groups mean publishing an OTA for each version.

## Wishlist

| # | Feature | Native part | Status |
|---|---|---|---|
| 1 | [Barcode scanner for food](#1-barcode-scanner-for-food) | `expo-camera`, camera permission | Planned |
| 2 | [Camera for meal photos in chat](#2-camera-for-meal-photos-in-chat) | Camera permission (comes with 1) | Planned |
| 3 | [Voice conversation with the coach](#3-voice-conversation-with-the-coach) | Probably none; check when designed | Idea |

### 1. Barcode scanner for food

Scan a product's barcode, look it up in [Open Food Facts](https://world.openfoodfacts.org), pick a portion, and log it to the day's nutrition. No AI tokens.

- **Native:** add `expo-camera` (barcode scanning for EAN-13/EAN-8/UPC) and a camera permission text. Today `expo-image-picker` has `cameraPermission: false`.
- **Server:** a lookup route (e.g. `GET /api/food/barcode/:ean`) that calls Open Food Facts and caches products in a table, so the contact header lives in one place and repeat scans are instant.
- **App:** a scan screen, a product card (kcal, carbs, protein and fat per 100 g and per serving, Nutri-Score when present), a portion picker (1 serving / 100 g / custom), and logging into `daily_diet_logs`, which the coach already reads. All six languages.
- **Fallback:** a product that isn't found offers "take a photo" instead, which uses the AI like a chat photo does today.
- **Licence:** the data is under ODbL, so the app credits "Open Food Facts" wherever it shows their data.
- **User-Agent:** Open Food Facts asks clients to send a contact address. Use `rooka/<app version> (rutger@rooka.io)` (agreed 4 Dec 2026).
- **Store forms:** Play Data safety and the App Store privacy labels gain camera use (scanning happens on the device; only the barcode number is sent).
- **Estimate:** 1–2 days.

### 2. Camera for meal photos in chat

The chat's attach button only opens the photo library (`launchImageLibraryAsync`). With the camera permission from item 1, it can also offer "Take photo" (`launchCameraAsync`), so a meal is logged without saving it to the library first. Small change once item 1's permission is in.

### 3. Voice conversation with the coach

The voice-note mic was hidden on 4 Dec 2026 (`VOICE_NOTES_ENABLED` in `src/app/(tabs)/coach.tsx`) because the keyboard's dictation works better. A real spoken conversation with the coach is the reason to bring voice back. `expo-audio` and the microphone permission are already in the current build, so this may not need a new one. Check when it's designed, and move it off this list if it's JS-only.

## Adding to the list

Add a row to the table, plus a short section: what it does, the native part, the server and app parts, open questions, and an estimate. When the release ships, move its items to a "Shipped in 1.2.0" section at the bottom.
