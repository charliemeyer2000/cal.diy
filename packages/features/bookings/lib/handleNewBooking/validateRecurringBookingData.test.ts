import { describe, expect, it } from "vitest";

import { HttpError } from "@calcom/lib/http-error";
import { Frequency } from "@calcom/prisma/zod-utils";

import { validateRecurringBookingData } from "./validateRecurringBookingData";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const FIRST_START = Date.parse("2030-03-04T15:00:00.000Z");
const weekly = { freq: Frequency.WEEKLY, interval: 1, count: 4 };

function buildSeries(
  startOffsetsMs: number[],
  overrides: Partial<{ eventTypeId: number; recurringEventId?: string; recurringCount?: number }> = {}
) {
  return startOffsetsMs.map((offset) => ({
    eventTypeId: 2,
    recurringEventId: "series-1",
    recurringCount: startOffsetsMs.length,
    start: new Date(FIRST_START + offset).toISOString(),
    ...overrides,
  }));
}

function expectRejected(fn: () => void, message: string) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).statusCode).toBe(400);
    expect((error as HttpError).message).toBe(message);
    return;
  }
  throw new Error("Expected validateRecurringBookingData to throw");
}

describe("validateRecurringBookingData", () => {
  it("rejects any batch for an event type that is not recurring", () => {
    expectRejected(
      () => validateRecurringBookingData({ bookings: buildSeries([0, 7 * DAY_MS]), recurringEvent: null }),
      "Event type is not a recurring event"
    );
  });

  it("rejects an empty batch", () => {
    expectRejected(
      () => validateRecurringBookingData({ bookings: [], recurringEvent: weekly }),
      "Recurring booking requires at least one occurrence"
    );
  });

  it("rejects more occurrences than the event type allows", () => {
    const bookings = buildSeries([0, 7, 14, 21, 28].map((days) => days * DAY_MS));
    expectRejected(
      () => validateRecurringBookingData({ bookings, recurringEvent: weekly }),
      "Number of occurrences exceeds the event type's recurring count"
    );
  });

  it("rejects a batch without a series identifier", () => {
    const bookings = buildSeries([0, 7 * DAY_MS], { recurringEventId: undefined });
    expectRejected(
      () => validateRecurringBookingData({ bookings, recurringEvent: weekly }),
      "Recurring booking requires a recurringEventId"
    );
  });

  it.each([
    ["eventTypeId", { eventTypeId: 3 }],
    ["recurringEventId", { recurringEventId: "series-2" }],
    ["recurringCount", { recurringCount: 3 }],
  ])("rejects occurrences with a different %s", (_field, override) => {
    const bookings = buildSeries([0, 7 * DAY_MS]);
    bookings[1] = { ...bookings[1], ...override };
    expectRejected(
      () => validateRecurringBookingData({ bookings, recurringEvent: weekly }),
      "All occurrences must share the same eventTypeId, recurringEventId and recurringCount"
    );
  });

  it("rejects a recurringCount that does not match the number of occurrences", () => {
    const bookings = buildSeries([0, 7 * DAY_MS], { recurringCount: 3 });
    expectRejected(
      () => validateRecurringBookingData({ bookings, recurringEvent: weekly }),
      "recurringCount must match the number of occurrences"
    );
  });

  it("rejects occurrences packed closer than the recurrence interval", () => {
    const bookings = buildSeries([0, HOUR_MS]);
    expectRejected(
      () => validateRecurringBookingData({ bookings, recurringEvent: weekly }),
      "Occurrences do not follow the event type's recurrence"
    );
  });

  it("rejects occurrences that are out of order", () => {
    const bookings = buildSeries([7 * DAY_MS, 0]);
    expectRejected(
      () => validateRecurringBookingData({ bookings, recurringEvent: weekly }),
      "Occurrences do not follow the event type's recurrence"
    );
  });

  it("respects the configured interval", () => {
    const bookings = buildSeries([0, 7 * DAY_MS]);
    expectRejected(
      () => validateRecurringBookingData({ bookings, recurringEvent: { ...weekly, interval: 2 } }),
      "Occurrences do not follow the event type's recurrence"
    );
  });

  it("accepts a weekly series, including a DST shift of one hour", () => {
    const bookings = buildSeries([0, 7 * DAY_MS - HOUR_MS, 14 * DAY_MS - HOUR_MS, 21 * DAY_MS]);
    expect(() => validateRecurringBookingData({ bookings, recurringEvent: weekly })).not.toThrow();
  });

  it("accepts a monthly series across February", () => {
    const bookings = ["2030-01-31T15:00:00.000Z", "2030-02-28T15:00:00.000Z", "2030-03-28T15:00:00.000Z"].map(
      (start) => ({ eventTypeId: 2, recurringEventId: "series-1", start })
    );
    expect(() =>
      validateRecurringBookingData({
        bookings,
        recurringEvent: { freq: Frequency.MONTHLY, interval: 1, count: 3 },
      })
    ).not.toThrow();
  });

  it("accepts a series without recurringCount, as sent by API v2", () => {
    const bookings = buildSeries([0, 7 * DAY_MS], { recurringCount: undefined });
    expect(() => validateRecurringBookingData({ bookings, recurringEvent: weekly })).not.toThrow();
  });
});
