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
| 4 | [Home screen widget](#4-home-screen-widget) | `expo-widgets` (iOS), Android widget library or SDK 58 | Idea |
| 5 | [Android Health Connect](#5-android-health-connect) | `react-native-health-connect`, Health Connect permissions | Planned |
| 6 | [Share photos to the coach](#6-share-photos-to-the-coach) | `expo-sharing` share extension (iOS), intent filter (Android), App Group | Planned |
| 7 | [Record a workout in rooka](#7-record-a-workout-in-rooka) | `expo-location` + `expo-task-manager`, background location, Android foreground service | Idea |
| 8 | [Smart trainer control (ERG)](#8-smart-trainer-control-erg) | Bluetooth library, Bluetooth permissions | Idea |
| 9 | [Photo "add only" permission](#9-photo-add-only-permission-ios) | `NSPhotoLibraryAddUsageDescription` (iOS) | Planned |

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

### 4. Home screen widget

Today's session at a glance on the home screen: the session (sport, title, minutes, rooka points, method chip such as "4×4"), tomorrow's session, and the week's progress (done of planned hours, the 7-day dot strip). Tapping it opens the app on that day.

- **iOS:** `expo-widgets` is in SDK 57 (iOS only). The widget is written in JSX with `@expo/ui/swift-ui` components, compiled into its own extension. Its config plugin adds the widget target and an App Group (`group.io.rooka.app`), so the provisioning profile changes (EAS handles that).
- **How the data gets there:** widgets can't call the API or run app code. The app pushes data in with `updateTimeline`. Sending the whole week as a timeline with one entry per day at midnight means the widget switches to the new day on its own, even when the app wasn't opened. Pushed on app open, plan refresh, a chat plan change, and a synced activity. Labels go in already translated, so the widget needs no locale files.
- **Sizes:** small (today) and medium (today, tomorrow and the week strip) to start.
- **Android:** `expo-widgets` only supports Android from SDK 58 (Jetpack Compose, snapshots only, so it can't switch day by itself at midnight). The other options are `react-native-android-widget` (its Expo support is unverified) or doing Android in the release after the SDK upgrade. Decide before 1.2.0. iOS first is the low-risk path.
- **Later, same module:** a Live Activity on the lock screen during a workout (iOS).
- **Estimate:** iOS 2–3 days, Android another 2 days.

### 5. Android Health Connect

Parity with Apple HealthKit on Android so athletes with Pixel Watch, Samsung Galaxy Watch, Fitbit, Polar, COROS, Oura or Whoop can sync workouts and recovery metrics (sleep, HRV, resting heart rate and weight) into rooka without needing a Garmin watch.

- **Native:** add `react-native-health-connect` + config plugin, Android `READ_SLEEP`, `READ_HEART_RATE`, `READ_HEART_RATE_VARIABILITY`, `READ_RESTING_HEART_RATE`, `READ_EXERCISE`, `READ_WEIGHT` permissions and the required Health Connect rationale activity.
- **Play Console:** complete the Health Connect declaration form and update Data Safety before submitting `1.2.0`.
- **Estimate:** 2–3 days.

### 6. Share photos to the coach

rooka shows up in the iOS and Android share sheet. Sharing a photo (a body-composition scan, a race result, a meal, a screenshot from another app) opens rooka on the coach chat with the photo attached in the input, so the athlete can add a question before sending. It doesn't send by itself: a photo without words gets a vaguer answer.

- **Native:** `expo-sharing` in SDK 57 can receive shares (marked experimental). Its config plugin in `app.json`: `ios.enabled` adds a share extension target, `ios.activationRule` with `supportsImageWithMaxCount` (e.g. 4), `ios.appGroupId`; `android.enabled` with `singleShareMimeTypes: ["image/*"]` and `multipleShareMimeTypes: ["image/*"]` adds the intent filters.
- **App Group:** the share extension needs one, and so does the widget (item 4). Use the same group (`group.io.rooka.app`) so both are set up and reviewed once.
- **Routing:** `src/app/+native-intent.ts` with `redirectSystemPath` sends the `expo-sharing` link to `/coach`.
- **App:** the coach screen reads the photos with `useIncomingShare()`, runs them through the existing attach path (resize, JPEG, base64, as in `launchImageLibraryAsync` in `src/app/(tabs)/coach.tsx`), puts them in the input, and calls `clearSharedPayloads()`. If the athlete isn't logged in, or hasn't given AI consent, the share waits until they have. Chat already checks `ai_consent` on the server.
- **Risk:** on iOS the extension opens the main app instead of handling the photo in the share sheet. Expo's docs say Apple doesn't officially support this and a future iOS version may break it. Many apps do the same.
- **Store forms:** no new data types (photos already go to the coach from the library), so privacy labels and Data safety stay the same.
- **Estimate:** about 1 day, plus testing on a real iPhone and Android phone.

### 7. Record a workout in rooka

A "Start workout" button that records time, distance, pace and route on the phone. Strava doesn't allow its data in an app with an AI coach (Dec 2026), so athletes who only record with Strava have to type every workout in by hand. A recording made in rooka is rooka's own data: the coach can use it, and it needs nobody's approval.

- **First version:** start from today's planned session or start a free one (run, ride, walk). Big timer, distance, current and average pace, manual laps, pause and finish. With a planned session, show the current step and count it down, with a sound or vibration at each change.
- **Later:** auto-pause, spoken cues, heart rate from a Bluetooth chest strap (shares its library with item 8), a Live Activity on the lock screen (shares its module with item 4).
- **Native:** `expo-location` and `expo-task-manager`. Recording has to go on with the screen locked, so on iOS the `location` background mode, and on Android a foreground service of type `location` with a permanent notification. Neither works in Expo Go.
- **Permissions:** Expo's docs ask for "Always" location on iOS for background recording. Test first whether a recording started in the open app also keeps running with "While using the app": fewer athletes will refuse that.
- **Store review:** Google probably counts recording with the screen off as background location: a declaration form, a short demo video and an explanation in the app before the permission prompt. Android 14+ foreground services are declared in Play Console too. Location is a new data type in the App Store privacy labels, Play Data safety and the privacy policy.
- **Server:** save it as a normal activity with route, laps and pace (`polyline`, `laps_json`), score it like a synced workout and link it to the planned session. If the same workout also arrives from a watch, keep one.
- **Don't lose a recording:** write points to the phone as they come in, so a crash or a phone without signal loses nothing, and upload when online.
- **Open questions:** may a recording be posted to Strava with "Post to Strava"? How much battery does an hour cost? Some Android brands stop background apps, so it needs testing on more than one phone.
- **Size:** the biggest item on this list, and most of the work is testing outdoors with the screen locked. Release it to a few athletes first.

### 8. Smart trainer control (ERG)

Connect a smart bike trainer over Bluetooth and let rooka set the resistance, so the athlete rides exactly the watts the coach planned.

- **What athletes have today:** planned bike sessions can already be sent to TrainerDay, whose app controls the trainer in ERG mode. This item keeps everything in rooka, and gets the finished ride back in without another app.
- **How:** most current trainers support the Bluetooth standard for fitness machines (FTMS), which lets an app set a target power. Check the exact commands against the FTMS specification when building. Older trainers with only their own protocol are left out.
- **Native:** a Bluetooth library with a config plugin. `react-native-ble-plx` is the best known, but its README doesn't mention the new React Native architecture and was last tested with much older Expo versions. Try it in a small test build before planning anything around it. Adds the Bluetooth permissions on both platforms.
- **App:** find and remember the trainer, then a ride screen with target and actual watts, cadence, heart rate, time left in the step and the next step. Skip a step, pause, make it 5% easier or harder, and switch ERG off. Keep the screen on.
- **Safety:** build the resistance up gradually, and let go of it when the athlete stops pedalling or the connection drops.
- **Needs:** the athlete's FTP, because the coach's bike steps are turned into watts, and item 7's recording screen and storage. Indoors it needs no GPS.
- **Testing:** a real trainer is a must, ideally from two brands.
- **Order:** after item 7. If 1.2.0 gets too big, move this to 1.3.0.

### 9. Photo "add only" permission (iOS)

Add `NSPhotoLibraryAddUsageDescription` to `app.json`. Without it, "Save Image" in the share sheet of a chat image asks for full access to the photo library, with a text about profile pictures. With it, iOS only asks to add a photo. Found 27 Dec 2026 with the year review image.

## Adding to the list

Add a row to the table, plus a short section: what it does, the native part, the server and app parts, open questions, and an estimate. When the release ships, move its items to a "Shipped in 1.2.0" section at the bottom.
