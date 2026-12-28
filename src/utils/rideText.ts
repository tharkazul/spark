/**
 * Whether a title or description is about cycling because of the word "ride". Only a word that
 * starts with it counts ("Long ride", "rides"), not one that ends in it: "strides" is running.
 * The sport types of Strava ("VirtualRide", "EBikeRide") are the exception.
 * MUST stay identical to server/services/rideText.js.
 */
const RIDE = /(?:^|[^a-z]|virtual|bike|gravel)ride/i;

export const mentionsRide = (text?: string | null): boolean => RIDE.test(String(text || ''));
