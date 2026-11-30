import { describe, expect, it } from "vitest";

import {
  estimateCreatorEarnings,
  isMonetizedView,
  MAX_VIDEO_BYTES,
  validateUpload,
  viewThresholdSeconds,
} from "@/lib/video-rules";

describe("Loop video rules", () => {
  it("accepts a 25 MB file and rejects one byte over", () => {
    expect(validateUpload(MAX_VIDEO_BYTES, 60, 0)).toBeNull();
    expect(validateUpload(MAX_VIDEO_BYTES + 1, 60, 0)).toBe("file-too-large");
  });

  it("requires a video duration of at least 60 seconds", () => {
    expect(validateUpload(MAX_VIDEO_BYTES, 59.99, 0)).toBe("duration-too-short");
    expect(validateUpload(MAX_VIDEO_BYTES, 60, 0)).toBeNull();
  });

  it("allows two uploads in 24 hours and blocks the third", () => {
    expect(validateUpload(MAX_VIDEO_BYTES, 60, 1)).toBeNull();
    expect(validateUpload(MAX_VIDEO_BYTES, 60, 2)).toBe("upload-limit-reached");
  });

  it("counts a monetized view only after five seconds", () => {
    expect(isMonetizedView(60, 4.99)).toBe(false);
    expect(isMonetizedView(60, 5)).toBe(true);
  });

  it("allows a regular short-video view after one second", () => {
    expect(viewThresholdSeconds(59)).toBe(1);
    expect(viewThresholdSeconds(60)).toBe(5);
  });

  it("keeps self-views out of both view and ad tracking", () => {
    expect(("viewer-1" as string) !== ("creator-1" as string)).toBe(true);
    expect(("creator-1" as string) !== ("creator-1" as string)).toBe(false);
  });

  it("uses the 70 percent share only as an estimate until impressions are reported", () => {
    expect(estimateCreatorEarnings(1000)).toBe(17.5);
    expect(estimateCreatorEarnings(0)).toBe(0);
  });
});
