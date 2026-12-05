import prismock from "@calcom/testing/lib/__mocks__/prisma";
import { getServerErrorFromUnknown } from "@calcom/lib/server/getServerErrorFromUnknown";
import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";
import makeMeHandler from "../make/api/subscriptions/me";
import zapierMeHandler from "../zapier/api/subscriptions/me";
import { validateAccountOrApiKey } from "../zapier/lib/validateAccountOrApiKey";

vi.mock("@calcom/features/auth/lib/oAuthAuthorization", () => ({ default: vi.fn() }));

const repeatedApiKeyQuery = { apiKey: ["cal_first", "cal_second"] };

function createRes() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as NextApiResponse & typeof res;
}

async function getStatusCodeOfRejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (err: unknown) => err
  );
  expect(error).not.toBeNull();
  return getServerErrorFromUnknown(error).statusCode;
}

describe("repeated apiKey query parameter", () => {
  beforeEach(() => {
    vi.spyOn(prismock.apiKey, "findFirst");
  });

  it.each([
    ["make", makeMeHandler],
    ["zapier", zapierMeHandler],
  ])("%s me handler rejects it with a 400 instead of a 500", async (_, handler) => {
    const req = { method: "GET", query: repeatedApiKeyQuery } as unknown as NextApiRequest;
    const res = createRes();

    expect(await getStatusCodeOfRejection(handler(req, res))).toBe(400);
    expect(prismock.apiKey.findFirst).not.toHaveBeenCalled();
  });

  it("zapier validateAccountOrApiKey rejects it with a 400 instead of a 500", async () => {
    const req = { method: "GET", query: repeatedApiKeyQuery, headers: {} } as unknown as NextApiRequest;

    expect(await getStatusCodeOfRejection(validateAccountOrApiKey(req))).toBe(400);
    expect(prismock.apiKey.findFirst).not.toHaveBeenCalled();
  });

  it("still answers a single invalid apiKey with a 401", async () => {
    const req = { method: "GET", query: { apiKey: "cal_invalid" } } as unknown as NextApiRequest;
    const res = createRes();

    await makeMeHandler(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ message: "API key not valid" });
  });
});
