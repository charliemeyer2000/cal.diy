import prismock from "@calcom/testing/lib/__mocks__/prisma";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../[...args]";

const { mockGetServerSession } = vi.hoisted(() => ({ mockGetServerSession: vi.fn() }));

vi.mock("@calcom/features/auth/lib/getServerSession", () => ({
  getServerSession: mockGetServerSession,
}));

type MockResponse = NextApiResponse & { _isEndCalled: () => boolean; _getJSONData: () => unknown };

const seedApp = (slug: string, dirName: string, enabled: boolean) =>
  prismock.app.create({ data: { slug, dirName, categories: ["other"], enabled } });

const sessionUser = { id: 101, email: "user@example.com" };

const callRoute = async (args: string[], method: "GET" | "POST" = "GET") => {
  const { req, res } = createMocks<NextApiRequest, MockResponse>({ method, query: { args } });
  await handler(req, res);
  return res;
};

describe("/api/integrations/[...args]", () => {
  beforeEach(() => {
    mockGetServerSession.mockResolvedValue(null);
  });

  it("ends the response when an app handler sets a status without a body", async () => {
    await seedApp("wipe-my-cal", "wipemycalother", true);

    const res = await callRoute(["wipemycalother", "wipe"]);

    expect(res._isEndCalled()).toBe(true);
    expect(res.statusCode).toBe(405);
  });

  it.each(["search", "get"])("returns 405 with a body for GET giphy/%s", async (endpoint) => {
    await seedApp("giphy", "giphy", true);

    const res = await callRoute(["giphy", endpoint]);

    expect(res._isEndCalled()).toBe(true);
    expect(res.statusCode).toBe(405);
    expect(res._getJSONData()).toEqual({ message: "Method not allowed" });
  });

  it("returns 401 from the Vital callback when there is no session", async () => {
    await seedApp("vital-automation", "vital", true);

    const res = await callRoute(["vital", "callback"]);

    expect(res._isEndCalled()).toBe(true);
    expect(res.statusCode).toBe(401);
  });

  it("returns 404 before running the handler when the app is disabled", async () => {
    await seedApp("giphy", "giphy", false);

    const res = await callRoute(["giphy", "search"], "POST");

    expect(res.statusCode).toBe(404);
    expect(res._getJSONData()).toEqual({ message: "App not found" });
  });

  it("runs the add handler of an enabled app", async () => {
    await seedApp("giphy", "giphy", true);
    mockGetServerSession.mockResolvedValue({ user: sessionUser });

    const res = await callRoute(["giphy", "add"]);

    expect(res.statusCode).toBe(200);
    expect(await prismock.credential.findFirst({ where: { appId: "giphy" } })).toMatchObject({
      userId: sessionUser.id,
    });
  });

  it("runs the declarative add handler of an enabled app", async () => {
    await seedApp("campfire", "campfire", true);
    mockGetServerSession.mockResolvedValue({ user: sessionUser });

    const res = await callRoute(["campfire", "add"]);

    expect(res.statusCode).toBe(200);
    expect(await prismock.credential.findFirst({ where: { appId: "campfire" } })).toMatchObject({
      userId: sessionUser.id,
    });
  });

  it("returns 404 when the app has no row in the App table", async () => {
    const res = await callRoute(["vital", "callback"]);

    expect(res.statusCode).toBe(404);
    expect(res._isEndCalled()).toBe(true);
  });
});
