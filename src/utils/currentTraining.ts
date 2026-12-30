/** Same ranges as server/services/currentTraining.js, which turns an answer into a starting point. */
export type CurrentTrainingUnit = 'km' | 'h';

export const CURRENT_TRAINING_RANGES: Record<CurrentTrainingUnit, string[]> = {
  km: ['0-5', '5-15', '15-30', '30-50', '50-70', '70+'],
  h: ['0-1', '1-3', '3-5', '5-8', '8-12', '12+'],
};

/** "15–30 km", "12+ h" */
export const rangeLabel = (range: string, unit: CurrentTrainingUnit): string => `${range.replace('-', '–')} ${unit}`;

/** What the server stores: "km:15-30". */
export const currentTrainingAnswer = (range: string | null, unit: CurrentTrainingUnit): string | undefined =>
  range ? `${unit}:${range}` : undefined;
