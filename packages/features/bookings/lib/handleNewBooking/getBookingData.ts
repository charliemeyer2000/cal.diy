import type { LocationObject } from "@calcom/app-store/locations";
import {
  getEventLocationType,
  getOrganizerInputLocationTypes,
  isAttendeeInputRequired,
  locationKeyToString,
  OrganizerDefaultConferencingAppType,
} from "@calcom/app-store/locations";
import dayjs from "@calcom/dayjs";
import { getCalEventResponses } from "@calcom/features/bookings/lib/getCalEventResponses";
import { ErrorCode } from "@calcom/lib/errorCodes";
import { HttpError } from "@calcom/lib/http-error";
import { withReporting } from "@calcom/lib/sentryWrapper";
import type { EventTypeCustomInput } from "@calcom/prisma/client";
import type z from "zod";
import { bookingCreateSchemaLegacyPropsForApi } from "../bookingCreateBodySchema";
import type { TgetBookingDataSchema } from "../getBookingDataSchema";
import type { getEventTypeResponse } from "./getEventTypesFromDB";
import { handleCustomInputs } from "./handleCustomInputs";

type ReqBodyWithEnd = TgetBookingDataSchema & { end: string };

const SCRIPT_CAPABLE_URL_SCHEME = /^[\s\u0000-\u001f]*(javascript|data|vbscript):/i;

/**
 * The location values the booker can offer for this event type. Mirrors the options built in BookingFields.tsx:
 * each configured location's type, or its label when several locations share an organizer-input type.
 * With no configured location the organizer's default conferencing app is used.
 */
const getBookableLocationValues = (eventLocations: LocationObject[]) => {
  if (eventLocations.length === 0) return new Set([OrganizerDefaultConferencingAppType]);

  const organizerInputTypes: string[] = getOrganizerInputLocationTypes();
  const typeCounts = new Map<string, number>();
  eventLocations.forEach(({ type }) => typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1));

  const values = new Set<string>();
  eventLocations.forEach((location) => {
    const eventLocationType = getEventLocationType(location.type);
    if (!eventLocationType) return;
    values.add(location.type);
    if (organizerInputTypes.includes(location.type) && (typeCounts.get(location.type) ?? 0) > 1) {
      const label =
        location.customLabel ||
        (location.type.startsWith("integrations:") ? eventLocationType.label : locationKeyToString(location));
      if (label) values.add(label);
    }
  });
  return values;
};

/**
 * The location response to store for the booking, or undefined when it has none to keep.
 * The stored response is also what the booking page, emails and webhooks see, so it must match the resolved location.
 */
const getValidatedLocationResponse = (
  location: { value?: string; optionValue?: string } | undefined,
  eventLocations: LocationObject[],
  isReschedule: boolean
) => {
  const locationType = location?.value;
  if (!locationType) return undefined;

  if (!getBookableLocationValues(eventLocations).has(locationType)) {
    // A reschedule pre-fills the original booking's location, which the organizer may have since removed.
    // Fall back to the event type's current location instead of blocking the reschedule.
    if (isReschedule) return undefined;
    throw new HttpError({ statusCode: 400, message: "Location is not available for this event type" });
  }

  // Only locations that ask the attendee for input (address, phone, free text) take the attendee's optionValue.
  // Every other location resolves to what the organizer configured.
  if (!isAttendeeInputRequired(locationType)) return { value: locationType, optionValue: "" };

  const optionValue = location.optionValue ?? "";
  if (SCRIPT_CAPABLE_URL_SCHEME.test(optionValue)) {
    throw new HttpError({ statusCode: 400, message: "Invalid location" });
  }
  return { value: locationType, optionValue };
};

// Define the function with underscore prefix
const _getBookingData = async <T extends z.ZodType>({
  reqBody,
  eventType,
  schema,
}: {
  reqBody: Record<string, any>;
  eventType: getEventTypeResponse;
  schema: T;
}) => {
  const parsedBody = await schema.parseAsync(reqBody);
  const parsedBodyWithEnd = (body: TgetBookingDataSchema): body is ReqBodyWithEnd => {
    // Use the event length to auto-set the event end time.
    if (!Object.prototype.hasOwnProperty.call(body, "end")) {
      body.end = dayjs.utc(body.start).add(eventType.length, "minutes").format();
    }
    return true;
  };
  if (!parsedBodyWithEnd(parsedBody)) {
    throw new Error(ErrorCode.RequestBodyWithouEnd);
  }
  // parsedBody.end is no longer an optional property.
  if (parsedBody.customInputs) {
    // Check if required custom inputs exist
    handleCustomInputs(eventType.customInputs as EventTypeCustomInput[], parsedBody.customInputs);
    const reqBodyWithLegacyProps = bookingCreateSchemaLegacyPropsForApi.parse(parsedBody);
    return {
      ...parsedBody,
      name: reqBodyWithLegacyProps.name,
      email: reqBodyWithLegacyProps.email,
      guests: reqBodyWithLegacyProps.guests,
      location: reqBodyWithLegacyProps.location || "",
      smsReminderNumber: reqBodyWithLegacyProps.smsReminderNumber,
      notes: reqBodyWithLegacyProps.notes,
      rescheduleReason: reqBodyWithLegacyProps.rescheduleReason,
      // So TS doesn't complain about unknown properties
      calEventUserFieldsResponses: undefined,
      calEventResponses: undefined,
      customInputs: undefined,
      attendeePhoneNumber: undefined,
    };
  }
  if (!parsedBody.responses) {
    throw new Error("`responses` must not be nullish");
  }
  const { location: submittedLocation, ...otherResponses } = parsedBody.responses;
  const location = getValidatedLocationResponse(
    submittedLocation,
    eventType.locations,
    !!parsedBody.rescheduleUid
  );
  const responses = location ? { ...otherResponses, location } : otherResponses;

  const { userFieldsResponses: calEventUserFieldsResponses, responses: calEventResponses } =
    getCalEventResponses({
      bookingFields: eventType.bookingFields,
      responses,
      seatsEnabled: !!eventType.seatsPerTimeSlot,
    });

  return {
    ...parsedBody,
    responses,
    name: responses.name,
    email: responses.email,
    attendeePhoneNumber: responses.attendeePhoneNumber,
    guests: responses.guests ? responses.guests : [],
    location: location ? location.optionValue || location.value : "",
    smsReminderNumber: responses.smsReminderNumber,
    notes: responses.notes || "",
    calEventUserFieldsResponses,
    rescheduleReason: responses.rescheduleReason,
    calEventResponses,
    // So TS doesn't complain about unknown properties
    customInputs: undefined,
  };
};

export const getBookingData = withReporting(_getBookingData, "getBookingData");

export type AwaitedBookingData = Awaited<ReturnType<typeof _getBookingData>>;
export type RescheduleReason = AwaitedBookingData["rescheduleReason"];
export type NoEmail = AwaitedBookingData["noEmail"];
export type AdditionalNotes = AwaitedBookingData["notes"];
export type ReqAppsStatus = AwaitedBookingData["appsStatus"];
export type SmsReminderNumber = AwaitedBookingData["smsReminderNumber"];
export type EventTypeId = AwaitedBookingData["eventTypeId"];
export type ReqBodyMetadata = ReqBodyWithEnd["metadata"];
