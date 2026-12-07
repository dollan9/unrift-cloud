import { describe, expect, it } from "vitest";
import { formatBytes, formatNumber } from "@/lib/format/bytes";
import {
  dateKeyInZone,
  isValidDateKey,
  relativeTime,
  shiftDateKey,
  todayKey,
} from "@/lib/format/time";

describe("byte and number formatting", () => {
  it("formats byte sizes with sensible precision", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(18_400_000_000, 1)).toBe("17.1 GB");
    expect(formatBytes(null)).toBe("—");
  });

  it("formats numbers and percentages", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(null)).toBe("—");
  });
});

describe("timezone-safe date keys", () => {
  it("derives the date in the requested zone", () => {
    const instant = new Date("2026-12-07T23:30:00.000Z");
    expect(dateKeyInZone(instant, "Europe/Stockholm")).toBe("2026-12-08");
    expect(dateKeyInZone(instant, "UTC")).toBe("2026-12-07");
    expect(todayKey("Europe/Stockholm")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("shifts dates across month and year boundaries", () => {
    expect(shiftDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDateKey("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("validates date keys strictly", () => {
    expect(isValidDateKey("2026-12-07")).toBe(true);
    expect(isValidDateKey("2026-02-30")).toBe(false);
    expect(isValidDateKey("2026-13-01")).toBe(false);
    expect(isValidDateKey("26-12-07")).toBe(false);
    expect(isValidDateKey(null)).toBe(false);
  });

  it("renders relative times", () => {
    const now = new Date("2026-12-07T10:00:00.000Z").getTime();
    expect(relativeTime("2026-12-07T09:55:00.000Z", now)).toBe("5 minutes ago");
    expect(relativeTime("2026-12-07T10:05:00.000Z", now)).toBe("in 5 minutes");
  });
});
