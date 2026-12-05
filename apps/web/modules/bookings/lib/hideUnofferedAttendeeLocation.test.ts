import { describe, expect, it } from "vitest";

import { hideUnofferedAttendeeLocation } from "./hideUnofferedAttendeeLocation";

const googleMeetOnly = [{ type: "integrations:google:meet" }];

const buildBooking = (
  location: string | null,
  submittedLocation: { value: string; optionValue: string }
) => ({
  uid: "booking-uid",
  location,
  responses: { name: "Booker", email: "booker@example.com", location: submittedLocation },
});

describe("hideUnofferedAttendeeLocation", () => {
  it.each([
    { value: "link", optionValue: "javascript:window.__calXssProbe=(window.__calXssProbe||0)+1" },
    { value: "link", optionValue: "https://example.com/probe-meeting" },
    { value: "attendeeInPerson", optionValue: "Attacker controlled address" },
    { value: "somewhereElse", optionValue: "Attacker controlled text" },
    { value: "notAConfiguredLocation", optionValue: "Attacker controlled fallback text" },
  ])("hides a stored $value location the event type doesn't take as attendee input", (submittedLocation) => {
    const booking = buildBooking(submittedLocation.optionValue, submittedLocation);

    const result = hideUnofferedAttendeeLocation(booking, googleMeetOnly);

    expect(result.location).toBeNull();
    expect(result.responses.location).toEqual({ value: submittedLocation.value, optionValue: "" });
    expect(JSON.stringify(result)).not.toContain(submittedLocation.optionValue);
    expect(result.uid).toBe("booking-uid");
  });

  it("keeps the configured location but drops a crafted optionValue stored alongside it", () => {
    const booking = buildBooking("integrations:google:meet", {
      value: "link",
      optionValue: "https://example.com/probe-meeting",
    });

    const result = hideUnofferedAttendeeLocation(booking, googleMeetOnly);

    expect(result.location).toBe("integrations:google:meet");
    expect(result.responses.location).toEqual({ value: "link", optionValue: "" });
  });

  it("keeps the attendee's input for a configured attendee-input location", () => {
    const booking = buildBooking("Coffee shop on Main St", {
      value: "somewhereElse",
      optionValue: "Coffee shop on Main St",
    });

    expect(hideUnofferedAttendeeLocation(booking, [{ type: "somewhereElse" }])).toBe(booking);
  });

  it("keeps a configured location stored without an optionValue", () => {
    const booking = buildBooking("https://organizer.example/meeting", { value: "link", optionValue: "" });

    expect(
      hideUnofferedAttendeeLocation(booking, [{ type: "link", link: "https://organizer.example/meeting" }])
    ).toBe(booking);
  });

  it("keeps a booking without a submitted location", () => {
    const booking = { location: "integrations:daily", responses: { name: "Booker" } };

    expect(hideUnofferedAttendeeLocation(booking, [{ type: "integrations:daily" }])).toBe(booking);
  });
});
