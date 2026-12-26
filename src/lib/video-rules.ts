export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const MIN_VIDEO_DURATION_SECONDS = 60;
export const MAX_UPLOADS_PER_24_HOURS = 10;
export const MONETIZED_VIEW_SECONDS = 5;
export const VIEW_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const CREATOR_REVENUE_SHARE = 0.7;
export const PAYOUT_THRESHOLD_ZAR = 18;
export const ESTIMATED_GROSS_ZAR_PER_THOUSAND_IMPRESSIONS = 25;

export type UploadRuleFailure = "file-too-large" | "duration-too-short" | "upload-limit-reached";

export function validateUpload(
  fileSizeBytes: number,
  durationSeconds: number,
  uploadsInLast24Hours: number,
): UploadRuleFailure | null {
  if (fileSizeBytes > MAX_VIDEO_BYTES || fileSizeBytes <= 0) return "file-too-large";
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return "duration-too-short";
  if (uploadsInLast24Hours >= MAX_UPLOADS_PER_24_HOURS) return "upload-limit-reached";
  return null;
}

export function isMonetizedView(durationSeconds: number, watchedSeconds: number): boolean {
  return durationSeconds >= MIN_VIDEO_DURATION_SECONDS && watchedSeconds >= MONETIZED_VIEW_SECONDS;
}

export function viewThresholdSeconds(durationSeconds: number): number {
  return durationSeconds >= MIN_VIDEO_DURATION_SECONDS ? MONETIZED_VIEW_SECONDS : 1;
}

export function estimateCreatorEarnings(impressions: number): number {
  return (impressions / 1000) * ESTIMATED_GROSS_ZAR_PER_THOUSAND_IMPRESSIONS * CREATOR_REVENUE_SHARE;
}
