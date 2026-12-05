import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFindUnique, mockFindPaymentCredentials, mockCaptureOrder } = vi.hoisted(() => ({
  mockFindUnique: vi.fn(),
  mockFindPaymentCredentials: vi.fn(),
  mockCaptureOrder: vi.fn(),
}));

vi.mock("@calcom/prisma", () => ({
  default: {
    booking: { findUnique: mockFindUnique, update: vi.fn() },
    payment: { update: vi.fn() },
  },
}));

vi.mock("@calcom/app-store/paypal/api/webhook", () => ({
  findPaymentCredentials: mockFindPaymentCredentials,
}));

vi.mock("@calcom/app-store/paypal/lib/Paypal", () => ({
  default: vi.fn().mockImplementation(function () {
    return { captureOrder: mockCaptureOrder };
  }),
}));

vi.mock("@calcom/lib/constants", () => ({
  IS_PRODUCTION: true,
}));

import handler from "../capture";

const VALID_UID = "6Y8BXb3VzmhLHHyLvFkbAP";

function createRes() {
  const res = {
    redirect: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
  };
  res.redirect.mockReturnValue(res);
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

async function callHandler(query: NextApiRequest["query"], method = "GET") {
  const req = { method, query } as NextApiRequest;
  const res = createRes();
  await handler(req, res as unknown as NextApiResponse);
  return res;
}

function redirectTargets(res: ReturnType<typeof createRes>): string[] {
  return res.redirect.mock.calls.map((call) => call[call.length - 1] as string);
}

function parseRedirect(location: string) {
  return new URL(location, "https://calendar.example.com");
}

describe("paypal capture handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindUnique.mockResolvedValue({ id: 1, userId: 1 });
    mockFindPaymentCredentials.mockResolvedValue({ clientId: "client", secretKey: "secret" });
    mockCaptureOrder.mockResolvedValue(true);
  });

  it("redirects to the booking with a success status when capture succeeds", async () => {
    const res = await callHandler({ bookingUid: VALID_UID, token: "order-token" });

    expect(redirectTargets(res)).toEqual([`/booking/${VALID_UID}?paypalPaymentStatus=success`]);
  });

  it("redirects once with a failed status when capture fails", async () => {
    mockCaptureOrder.mockResolvedValue(false);

    const res = await callHandler({ bookingUid: VALID_UID, token: "order-token" });

    expect(redirectTargets(res)).toEqual([`/booking/${VALID_UID}?paypalPaymentStatus=failed`]);
  });

  it("does not let bookingUid inject its own paypalPaymentStatus", async () => {
    const injectedUid = `${VALID_UID}?paypalPaymentStatus=success&injected=`;

    const res = await callHandler({ bookingUid: injectedUid });

    expect(mockFindUnique).not.toHaveBeenCalled();
    for (const location of redirectTargets(res)) {
      const url = parseRedirect(location);
      expect(url.searchParams.getAll("paypalPaymentStatus")).toEqual(["failed"]);
      expect(url.searchParams.has("injected")).toBe(false);
    }
    expect(res.redirect).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it.each([
    ["a path traversal", "../../settings"],
    ["a slash", `${VALID_UID}/extra`],
    ["a fragment", `${VALID_UID}#paypalPaymentStatus=success`],
    ["an array", [VALID_UID, "other"]],
    ["a missing value", undefined],
  ])("rejects a bookingUid containing %s without redirecting", async (_label, bookingUid) => {
    const res = await callHandler({ bookingUid, token: "order-token" });

    expect(mockFindUnique).not.toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("redirects with a failed status when the booking is not found", async () => {
    mockFindUnique.mockResolvedValue(null);

    const res = await callHandler({ bookingUid: VALID_UID, token: "order-token" });

    expect(redirectTargets(res)).toEqual([`/booking/${VALID_UID}?paypalPaymentStatus=failed`]);
  });
});
