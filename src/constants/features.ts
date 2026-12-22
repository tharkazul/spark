// Launch switches for features that are parked, not deleted. Flip one back to
// true to restore the feature; the code behind it is left in place.

// Live coaching read the workout from Garmin LiveTrack, which has no official API;
// reading it breaks Garmin's developer license. Parked until there is an official
// source (e.g. a Connect IQ app). Mirrors settings.enabled in
// server/services/liveSessionWorker.js.
export const LIVE_COACHING_ENABLED = false;

// Strava is out of rooka since 22 Dec 2026: its API Policy doesn't allow Strava data in an app
// with an AI coach. This hides its cards under Profile -> Connections. Mirrors STRAVA_ENABLED in
// server/services/stravaRemoval.js, which has to be on as well.
export const STRAVA_ENABLED = false;

// The Home card that asks Garmin and Apple Health athletes to connect Strava too. Rewrite
// home.stravaCardBody before turning this back on: it says rooka adds the workout by itself,
// and that is opt-in now.
export const STRAVA_HOME_CARD_ENABLED = false;

// Weekly quests are off: they were generated without looking at the plan and
// could add load the plan didn't ask for. To be replaced by achievements.
// Mirrors QUESTS_ENABLED in server/services/utils.js.
export const QUESTS_ENABLED = false;

// Features this build has that the server may rely on (sent as X-App-Caps).
// The coach's feature reminders only mention a screen when the athlete's app has it,
// and store-offer discount codes are only accepted from builds that can open the
// code's own paywall (server/routes/discounts.js).
// Add a name here when a release adds such a feature.
export const APP_CAPABILITIES = ['health-connect', 'home-town', 'store-offer-codes'];
