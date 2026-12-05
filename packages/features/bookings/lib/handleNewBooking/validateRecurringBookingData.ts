import { HttpError } from "@calcom/lib/http-error";
import { Frequency } from "@calcom/prisma/zod-utils";
import type { RecurringEvent } from "@calcom/types/Calendar";

type RecurringBookingOccurrence = {
  eventTypeId: number;
  start: string;
  recurringEventId?: string;
  recurringCount?: number;
};

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// Shortest gap a single interval of each frequency can produce (e.g. February for MONTHLY).
const MIN_PERIOD_MS: Record<Frequency, number> = {
  [Frequency.YEARLY]: 365 * DAY_MS,
  [Frequency.MONTHLY]: 28 * DAY_MS,
  [Frequency.WEEKLY]: 7 * DAY_MS,
  [Frequency.DAILY]: DAY_MS,
  [Frequency.HOURLY]: HOUR_MS,
  [Frequency.MINUTELY]: MINUTE_MS,
  [Frequency.SECONDLY]: SECOND_MS,
};

// Occurrences keep the booker's wall-clock time, so a DST transition can shorten the UTC gap.
const DST_TOLERANCE_MS = 3 * HOUR_MS;

const invalid = (message: string) => new HttpError({ statusCode: 400, message });

export const validateRecurringBookingData = ({
  bookings,
  recurringEvent,
}: {
  bookings: RecurringBookingOccurrence[];
  recurringEvent: RecurringEvent | null | undefined;
}) => {
  if (!recurringEvent) {
    throw invalid("Event type is not a recurring event");
  }

  if (!Array.isArray(bookings) || bookings.length === 0) {
    throw invalid("Recurring booking requires at least one occurrence");
  }

  if (bookings.length > recurringEvent.count) {
    throw invalid("Number of occurrences exceeds the event type's recurring count");
  }

  const [firstBooking] = bookings;
  if (!firstBooking.recurringEventId) {
    throw invalid("Recurring booking requires a recurringEventId");
  }

  const isConsistentSeries = bookings.every(
    (booking) =>
      booking.eventTypeId === firstBooking.eventTypeId &&
      booking.recurringEventId === firstBooking.recurringEventId &&
      booking.recurringCount === firstBooking.recurringCount
  );
  if (!isConsistentSeries) {
    throw invalid("All occurrences must share the same eventTypeId, recurringEventId and recurringCount");
  }

  if (firstBooking.recurringCount !== undefined && firstBooking.recurringCount !== bookings.length) {
    throw invalid("recurringCount must match the number of occurrences");
  }

  const minPeriodMs = MIN_PERIOD_MS[recurringEvent.freq];
  if (minPeriodMs === undefined) {
    throw invalid("Unsupported recurring event frequency");
  }
  const intervalPeriodMs = Math.max(1, recurringEvent.interval || 1) * minPeriodMs;
  const minGapMs = minPeriodMs >= DAY_MS ? intervalPeriodMs - DST_TOLERANCE_MS : intervalPeriodMs;

  const startTimes = bookings.map((booking) => new Date(booking.start).getTime());
  if (startTimes.some(Number.isNaN)) {
    throw invalid("Invalid occurrence start time");
  }

  for (let i = 1; i < startTimes.length; i++) {
    if (startTimes[i] - startTimes[i - 1] < minGapMs) {
      throw invalid("Occurrences do not follow the event type's recurrence");
    }
  }
};
