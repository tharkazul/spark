import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'rooka.usageStatsNoticeShown';

/**
 * Athletes are told once that usage statistics are recorded and where to turn them off: new ones
 * on the welcome screen, everyone else in a pop-up (the privacy policy promises notice).
 */
export const usageNoticeShown = async (): Promise<boolean> => Boolean(await AsyncStorage.getItem(KEY));
export const markUsageNoticeShown = (): void => {
  AsyncStorage.setItem(KEY, '1').catch(() => {});
};
