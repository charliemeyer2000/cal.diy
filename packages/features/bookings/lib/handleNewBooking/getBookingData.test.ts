import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";

import { OrganizerDefaultConferencingAppType } from "@calcom/app-store/locations";
import { getCalEventResponses } from "@calcom/features/bookings/lib/getCalEventResponses";

import { getBookingData } from "./getBookingData";
import type { getEventTypeResponse } from "./getEventTypesFromDB";

// Mock the dependencies
vi.mock("@calcom/features/bookings/lib/getCalEventResponses", () => ({
  getCalEventResponses: vi.fn().mockReturnValue({
    userFieldsResponses: {},
    responses: {},
  }),
}));

vi.mock("@calcom/lib/sentryWrapper", () => ({
  withReporting: (fn: Function) => fn,
}));

const createMockEventType = (overrides: Partial<getEventTypeResponse> = {}): getEventTypeResponse => {
  return {
    id: 1,
    length: 30,
    bookingFields: [
      { name: "name", type: "name", required: true },
      { name: "email", type: "email", required: true },
      { name: "location", type: "radioInput", required: false },
    ],
    customInputs: [],
    seatsPerTimeSlot: null,
    locations: [],
    ...overrides,
  } as getEventTypeResponse;
};

const createMockSchema = () => {
  return z.object({
    eventTypeId: z.number(),
    start: z.string(),
    end: z.string().optional(),
    timeZone: z.string(),
    language: z.string(),
    metadata: z.record(z.string()),
    rescheduleUid: z.string().optional(),
    responses: z.object({
      name: z.string(),
      email: z.string(),
      location: z
        .object({
          value: z.string(),
          optionValue: z.string().optional(),
        })
        .optional(),
      attendeePhoneNumber: z.string().optional(),
      guests: z.array(z.string()).optional(),
      smsReminderNumber: z.string().optional(),
      notes: z.string().optional(),
      rescheduleReason: z.string().optional(),
    }),
  });
};

describe("getBookingData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("location validation against the event type's configured locations", () => {
    const googleMeetOnlyEventType = () =>
      createMockEventType({ locations: [{ type: "integrations:google:meet" }] });

    const buildReqBody = (location: { value: string; optionValue?: string }) => ({
      eventTypeId: 1,
      start: "2024-01-15T10:00:00.000Z",
      end: "2024-01-15T10:30:00.000Z",
      timeZone: "UTC",
      language: "en",
      metadata: {},
      responses: { name: "Test User", email: "test@example.com", location },
    });

    it.each([
      { value: "link", optionValue: "https://example.com/probe-meeting" },
      { value: "link", optionValue: "javascript:window.__calXssProbe=1" },
      { value: "attendeeInPerson", optionValue: "Attacker controlled address" },
      { value: "somewhereElse", optionValue: "Attacker controlled text" },
      { value: "notAConfiguredLocation", optionValue: "Attacker controlled fallback text" },
    ])("rejects unconfigured location type $value", async (location) => {
      await expect(
        getBookingData({
          reqBody: buildReqBody(location),
          eventType: googleMeetOnlyEventType(),
          schema: createMockSchema(),
        })
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("ignores optionValue when no location type is selected", async () => {
      const result = await getBookingData({
        reqBody: buildReqBody({ value: "", optionValue: "Attacker controlled text" }),
        eventType: googleMeetOnlyEventType(),
        schema: createMockSchema(),
      });

      expect(result.location).toBe("");
      expect(result.responses).not.toHaveProperty("location");
    });

    it("ignores optionValue for a configured location that takes no attendee input", async () => {
      const result = await getBookingData({
        reqBody: buildReqBody({
          value: "integrations:google:meet",
          optionValue: "https://example.com/probe-meeting",
        }),
        eventType: googleMeetOnlyEventType(),
        schema: createMockSchema(),
      });

      expect(result.location).toBe("integrations:google:meet");
      expect(result.responses.location).toEqual({ value: "integrations:google:meet", optionValue: "" });
      expect(getCalEventResponses).toHaveBeenCalledWith(
        expect.objectContaining({
          responses: expect.objectContaining({
            location: { value: "integrations:google:meet", optionValue: "" },
          }),
        })
      );
    });

    it("ignores optionValue for an organizer-configured link and keeps the type", async () => {
      const result = await getBookingData({
        reqBody: buildReqBody({ value: "link", optionValue: "https://example.com/probe-meeting" }),
        eventType: createMockEventType({ locations: [{ type: "link", link: "https://organizer.example" }] }),
        schema: createMockSchema(),
      });

      expect(result.location).toBe("link");
      expect(result.responses.location).toEqual({ value: "link", optionValue: "" });
    });

    it("accepts the label the booker sends for one of several organizer-configured links", async () => {
      const result = await getBookingData({
        reqBody: buildReqBody({ value: "https://second.example", optionValue: "" }),
        eventType: createMockEventType({
          locations: [
            { type: "link", link: "https://first.example" },
            { type: "link", link: "https://second.example" },
          ],
        }),
        schema: createMockSchema(),
      });

      expect(result.location).toBe("https://second.example");
    });

    it("rejects a label that matches no organizer-configured location", async () => {
      await expect(
        getBookingData({
          reqBody: buildReqBody({ value: "https://attacker.example", optionValue: "" }),
          eventType: createMockEventType({
            locations: [
              { type: "link", link: "https://first.example" },
              { type: "link", link: "https://second.example" },
            ],
          }),
          schema: createMockSchema(),
        })
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it("uses the attendee's input for a configured attendee-input location", async () => {
      const result = await getBookingData({
        reqBody: buildReqBody({ value: "somewhereElse", optionValue: "Coffee shop on Main St" }),
        eventType: createMockEventType({ locations: [{ type: "somewhereElse" }] }),
        schema: createMockSchema(),
      });

      expect(result.location).toBe("Coffee shop on Main St");
      expect(result.responses.location).toEqual({ value: "somewhereElse", optionValue: "Coffee shop on Main St" });
    });

    it.each([
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "data:text/html,<b>x</b>",
      "vbscript:msgbox(1)",
    ])("rejects attendee input with a script-capable URL scheme: %s", async (optionValue) => {
      await expect(
        getBookingData({
          reqBody: buildReqBody({ value: "somewhereElse", optionValue }),
          eventType: createMockEventType({ locations: [{ type: "somewhereElse" }] }),
          schema: createMockSchema(),
        })
      ).rejects.toMatchObject({ statusCode: 400 });
    });
    describe("on reschedule", () => {
      const buildRescheduleReqBody = (location: { value: string; optionValue?: string }) => ({
        ...buildReqBody(location),
        rescheduleUid: "original-booking-uid",
      });

      it.each([
        { value: "integrations:daily", optionValue: "" },
        { value: "attendeeInPerson", optionValue: "Old office address" },
        { value: "link", optionValue: "https://example.com/probe-meeting" },
        { value: "notAConfiguredLocation", optionValue: "Attacker controlled fallback text" },
      ])("drops a location the event type no longer offers ($value) so the configured one is used", async (location) => {
        const result = await getBookingData({
          reqBody: buildRescheduleReqBody(location),
          eventType: googleMeetOnlyEventType(),
          schema: createMockSchema(),
        });

        expect(result.location).toBe("");
        expect(result.responses).not.toHaveProperty("location");
      });

      it("keeps a location the event type still offers", async () => {
        const result = await getBookingData({
          reqBody: buildRescheduleReqBody({ value: "somewhereElse", optionValue: "Coffee shop on Main St" }),
          eventType: createMockEventType({ locations: [{ type: "somewhereElse" }] }),
          schema: createMockSchema(),
        });

        expect(result.location).toBe("Coffee shop on Main St");
      });

      it("still rejects attendee input with a script-capable URL scheme", async () => {
        await expect(
          getBookingData({
            reqBody: buildRescheduleReqBody({ value: "somewhereElse", optionValue: "javascript:alert(1)" }),
            eventType: createMockEventType({ locations: [{ type: "somewhereElse" }] }),
            schema: createMockSchema(),
          })
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });
  });

  describe("location extraction", () => {
    it("should ignore optionValue when location type is OrganizerDefaultConferencingAppType", async () => {
      const mockEventType = createMockEventType();
      const schema = createMockSchema();

      const reqBody = {
        eventTypeId: 1,
        start: "2024-01-15T10:00:00.000Z",
        end: "2024-01-15T10:30:00.000Z",
        timeZone: "America/New_York",
        language: "en",
        metadata: {},
        responses: {
          name: "Test User",
          email: "test@example.com",
          location: {
            value: OrganizerDefaultConferencingAppType, // "conferencing"
            optionValue: "+15551234567", // Phone number that should be ignored
          },
        },
      };

      const result = await getBookingData({
        reqBody,
        eventType: mockEventType,
        schema,
      });

      // The location should be the conferencing type, NOT the phone number
      expect(result.location).toBe(OrganizerDefaultConferencingAppType);
      expect(result.location).not.toBe("+15551234567");
    });

    it("should use optionValue for non-OrganizerDefaultConferencingAppType locations", async () => {
      const mockEventType = createMockEventType({ locations: [{ type: "phone" }] });
      const schema = createMockSchema();

      const reqBody = {
        eventTypeId: 1,
        start: "2024-01-15T10:00:00.000Z",
        end: "2024-01-15T10:30:00.000Z",
        timeZone: "America/New_York",
        language: "en",
        metadata: {},
        responses: {
          name: "Test User",
          email: "test@example.com",
          location: {
            value: "phone",
            optionValue: "+15551234567",
          },
        },
      };

      const result = await getBookingData({
        reqBody,
        eventType: mockEventType,
        schema,
      });

      // For phone location type, optionValue should be used
      expect(result.location).toBe("+15551234567");
    });

    it("should fall back to value when optionValue is empty for non-conferencing locations", async () => {
      const mockEventType = createMockEventType({ locations: [{ type: "integrations:daily" }] });
      const schema = createMockSchema();

      const reqBody = {
        eventTypeId: 1,
        start: "2024-01-15T10:00:00.000Z",
        end: "2024-01-15T10:30:00.000Z",
        timeZone: "America/New_York",
        language: "en",
        metadata: {},
        responses: {
          name: "Test User",
          email: "test@example.com",
          location: {
            value: "integrations:daily",
            optionValue: "",
          },
        },
      };

      const result = await getBookingData({
        reqBody,
        eventType: mockEventType,
        schema,
      });

      // Should fall back to value when optionValue is empty
      expect(result.location).toBe("integrations:daily");
    });

    it("should return empty string when location is not provided", async () => {
      const mockEventType = createMockEventType();
      const schema = createMockSchema();

      const reqBody = {
        eventTypeId: 1,
        start: "2024-01-15T10:00:00.000Z",
        end: "2024-01-15T10:30:00.000Z",
        timeZone: "America/New_York",
        language: "en",
        metadata: {},
        responses: {
          name: "Test User",
          email: "test@example.com",
          // No location provided
        },
      };

      const result = await getBookingData({
        reqBody,
        eventType: mockEventType,
        schema,
      });

      expect(result.location).toBe("");
    });

    it("should use OrganizerDefaultConferencingAppType value even when optionValue contains meeting URL", async () => {
      const mockEventType = createMockEventType();
      const schema = createMockSchema();

      const reqBody = {
        eventTypeId: 1,
        start: "2024-01-15T10:00:00.000Z",
        end: "2024-01-15T10:30:00.000Z",
        timeZone: "America/New_York",
        language: "en",
        metadata: {},
        responses: {
          name: "Test User",
          email: "test@example.com",
          location: {
            value: OrganizerDefaultConferencingAppType,
            optionValue: "https://meet.google.com/abc-defg-hij", // Should be ignored
          },
        },
      };

      const result = await getBookingData({
        reqBody,
        eventType: mockEventType,
        schema,
      });

      // The location should be the conferencing type, NOT the URL
      expect(result.location).toBe(OrganizerDefaultConferencingAppType);
    });
  });
});
