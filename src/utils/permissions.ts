import { QUESTS_ENABLED } from '../constants/features';
import { SubscriptionTier } from '../types/user';

export const hasSubscriptionTier = (tier?: SubscriptionTier): boolean => {
  return tier === 'subscription' || tier === 'rooka_plus' || tier === 'premium' || tier === 'admin';
};

export const hasPremiumTier = (tier?: SubscriptionTier): boolean => {
  return tier === 'premium' || tier === 'admin';
};

export const isAdmin = (tier?: SubscriptionTier): boolean => {
  return tier === 'admin';
};

export const canAccessLeaderboard = (tier?: SubscriptionTier, isSubscribed?: boolean): boolean => {
  return hasSubscriptionTier(tier) || Boolean(isSubscribed);
};

export const canAccessQuests = (tier?: SubscriptionTier, isSubscribed?: boolean): boolean => {
  return QUESTS_ENABLED && (hasSubscriptionTier(tier) || Boolean(isSubscribed));
};

export const canConfigureCoach = (tier?: SubscriptionTier): boolean => {
  return hasPremiumTier(tier);
};

// The rooka.io credit in Strava captions is only optional from rooka+ upwards;
// free accounts always carry it. Mirrors canHideRookaLink in server/services/utils.js
// — the server enforces this on read and write, this only drives the UI.
export const canHideRookaLink = (tier?: SubscriptionTier, isSubscribed?: boolean): boolean => {
  return hasSubscriptionTier(tier) || Boolean(isSubscribed);
};

export const canEditWorkouts = (tier?: SubscriptionTier, isSubscribed?: boolean): boolean => {
  return hasSubscriptionTier(tier) || Boolean(isSubscribed);
};

