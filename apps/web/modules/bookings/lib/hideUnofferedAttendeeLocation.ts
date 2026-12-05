import { isAttendeeInputRequired } from "@calcom/app-store/locations";

type BookingWithLocation = {
  location: string | null;
  responses: Record<string, unknown>;
};

const getSubmittedLocation = (responses: Record<string, unknown>) => {
  const location = responses.location;
  if (!location || typeof location !== "object") return null;
  const { value, optionValue } = location as { value?: unknown; optionValue?: unknown };
  return {
    value: typeof value === "string" ? value : "",
    optionValue: typeof optionValue === "string" ? optionValue : "",
  };
};

/**
 * Bookings made before the booking location was validated can hold a booker-chosen `optionValue` as their
 * location even though the event type's location takes no attendee input. Don't surface that value.
 * `eventLocations` is the event type's stored `locations` JSON.
 */
export const hideUnofferedAttendeeLocation = <T extends BookingWithLocation>(
  booking: T,
  eventLocations: unknown
): T => {
  const submittedLocation = getSubmittedLocation(booking.responses);
  if (!submittedLocation?.optionValue) return booking;

  const takesAttendeeInput =
    isAttendeeInputRequired(submittedLocation.value) &&
    Array.isArray(eventLocations) &&
    eventLocations.some(
      (location) => typeof location === "object" && location?.type === submittedLocation.value
    );
  if (takesAttendeeInput) return booking;

  return {
    ...booking,
    location: booking.location === submittedLocation.optionValue ? null : booking.location,
    responses: { ...booking.responses, location: { value: submittedLocation.value, optionValue: "" } },
  };
};
