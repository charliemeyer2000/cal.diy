import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { queryRaw, ratelimitConfigs, unkeyLimit } = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  ratelimitConfigs: [] as Array<{ onError: (err: Error, identifier: string) => unknown }>,
  unkeyLimit: vi.fn(),
}));

vi.mock("@calcom/prisma", () => ({
  default: {
    $queryRaw: queryRaw,
    rateLimitCounter: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  },
}));

vi.mock("@unkey/ratelimit", () => ({
  Ratelimit: vi.fn().mockImplementation(function (config: (typeof ratelimitConfigs)[number]) {
    ratelimitConfigs.push(config);
    return { limit: unkeyLimit };
  }),
}));

import process from "node:process";
import { rateLimiter } from "./rateLimit";

const dbRow = (count: number) => [{ count, expiresAt: new Date(Date.now() + 60_000) }];

describe("rateLimiter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ratelimitConfigs.length = 0;
  });

  afterEach(() => {
    delete process.env.UNKEY_ROOT_KEY;
  });

  it("uses the database counter instead of allowing everything when UNKEY_ROOT_KEY is unset", async () => {
    delete process.env.UNKEY_ROOT_KEY;
    queryRaw.mockResolvedValueOnce(dbRow(10)).mockResolvedValueOnce(dbRow(11));

    expect(await rateLimiter()({ identifier: "ip-hash" })).toMatchObject({ success: true, remaining: 0 });
    expect(await rateLimiter()({ identifier: "ip-hash" })).toMatchObject({ success: false, limit: 10 });
    expect(queryRaw.mock.calls[0]).toContain("core:ip-hash");
  });

  it("falls back to the database counter when Unkey errors", async () => {
    process.env.UNKEY_ROOT_KEY = "unkey_test";
    unkeyLimit.mockImplementation((identifier: string) =>
      ratelimitConfigs[0].onError(new Error("boom"), identifier)
    );
    queryRaw.mockResolvedValueOnce(dbRow(11));

    expect(await rateLimiter()({ identifier: "ip-hash" })).toMatchObject({ success: false });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it("uses Unkey when it answers", async () => {
    process.env.UNKEY_ROOT_KEY = "unkey_test";
    unkeyLimit.mockResolvedValue({ success: false, limit: 10, remaining: 0, reset: 0 });

    expect(await rateLimiter()({ identifier: "ip-hash" })).toMatchObject({ success: false });
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
