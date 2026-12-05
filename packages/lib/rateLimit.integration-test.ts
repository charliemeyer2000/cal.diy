import process from "node:process";
import { prisma } from "@calcom/prisma";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { checkRateLimitAndThrowError } from "./checkRateLimitAndThrowError";
import { HttpError } from "./http-error";
import { rateLimiter } from "./rateLimit";

const prefix = `rl-test-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
let originalUnkeyRootKey: string | undefined;

beforeAll(() => {
  originalUnkeyRootKey = process.env.UNKEY_ROOT_KEY;
  delete process.env.UNKEY_ROOT_KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  process.env.UNKEY_ROOT_KEY = originalUnkeyRootKey;
  await prisma.rateLimitCounter.deleteMany({ where: { key: { contains: prefix } } });
});

describe("rateLimiter without UNKEY_ROOT_KEY", () => {
  it("rejects requests over the core limit of 10 per minute", async () => {
    const identifier = `${prefix}:sequential`;
    const results = [];
    for (let i = 0; i < 12; i++) {
      results.push(await rateLimiter()({ identifier }));
    }

    expect(results.slice(0, 10).every((r) => r.success)).toBe(true);
    expect(results.slice(10).every((r) => !r.success)).toBe(true);
    expect(results[11].remaining).toBe(0);
    expect(results[11].reset).toBeGreaterThan(Date.now());
  });

  it("counts concurrent requests atomically", async () => {
    const identifier = `${prefix}:concurrent`;
    const results = await Promise.all(Array.from({ length: 20 }, () => rateLimiter()({ identifier })));

    expect(results.filter((r) => r.success)).toHaveLength(10);
  });

  it("keeps identifiers and namespaces independent", async () => {
    const identifier = `${prefix}:independent`;
    for (let i = 0; i < 10; i++) await rateLimiter()({ identifier });

    expect((await rateLimiter()({ identifier })).success).toBe(false);
    expect((await rateLimiter()({ identifier: `${identifier}-other` })).success).toBe(true);
    expect((await rateLimiter()({ identifier, rateLimitingType: "common" })).success).toBe(true);
  });

  it("starts a fresh window once the previous one has passed", async () => {
    const identifier = `${prefix}:window`;
    for (let i = 0; i < 11; i++) await rateLimiter()({ identifier });
    expect((await rateLimiter()({ identifier })).success).toBe(false);

    const nextWindow = Date.now() + 60_000;
    vi.spyOn(Date, "now").mockReturnValue(nextWindow);

    expect((await rateLimiter()({ identifier })).success).toBe(true);
  });

  it("makes checkRateLimitAndThrowError throw a 429 once the limit is reached", async () => {
    const identifier = `${prefix}:throw`;
    for (let i = 0; i < 10; i++) await checkRateLimitAndThrowError({ identifier });

    const error = await checkRateLimitAndThrowError({ identifier }).catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.statusCode).toBe(429);
  });
});
