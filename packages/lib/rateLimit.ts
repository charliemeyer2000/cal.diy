import process from "node:process";
import prisma from "@calcom/prisma";
import { type Limit, type LimitOptions, Ratelimit, type RatelimitResponse } from "@unkey/ratelimit";
import { isIpInBanListString } from "./getIP";
import logger from "./logger";

const log = logger.getSubLogger({ prefix: ["RateLimit"] });

export type { RatelimitResponse };

export type RateLimitHelper = {
  rateLimitingType?:
    | "core"
    | "forcedSlowMode"
    | "common"
    | "api"
    | "ai"
    | "sms"
    | "smsMonth"
    | "instantMeeting";
  identifier: string;
  opts?: LimitOptions;
  /**
   * Using a callback instead of a regular return to provide headers even
   * when the rate limit is reached and an error is thrown.
   **/
  onRateLimiterResponse?: (response: RatelimitResponse) => void;
};

export const API_KEY_RATE_LIMIT = 30;

type RateLimitingType = NonNullable<RateLimitHelper["rateLimitingType"]>;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

const RATE_LIMITS: Record<RateLimitingType, { limit: number; duration: number }> = {
  core: { limit: 10, duration: MINUTE },
  instantMeeting: { limit: 1, duration: 10 * MINUTE },
  common: { limit: 200, duration: MINUTE },
  forcedSlowMode: { limit: 1, duration: 30 * SECOND },
  api: { limit: API_KEY_RATE_LIMIT, duration: MINUTE },
  ai: { limit: 20, duration: DAY },
  sms: { limit: 50, duration: 5 * MINUTE },
  smsMonth: { limit: 250, duration: 30 * DAY },
};

const STALE_ROW_CLEANUP_PROBABILITY = 0.01;

function durationToMs(duration: Limit["duration"]): number {
  if (typeof duration === "number") return duration;
  const match = /^(\d+)\s*(ms|s|m|h|d)$/.exec(duration);
  if (!match) throw new Error(`Unsupported rate limit duration: ${duration}`);
  const unitMs = { ms: 1, s: SECOND, m: MINUTE, h: 60 * MINUTE, d: DAY }[
    match[2] as "ms" | "s" | "m" | "h" | "d"
  ];
  return Number(match[1]) * unitMs;
}

/**
 * Fixed-window counter in Postgres, shared by every serverless instance.
 * Used whenever Unkey is not configured or cannot answer, so the limiter never fails open.
 */
async function limitWithDatabase(
  namespace: RateLimitingType,
  identifier: string,
  opts?: LimitOptions
): Promise<RatelimitResponse> {
  const limit = opts?.limit?.limit ?? RATE_LIMITS[namespace].limit;
  const duration = opts?.limit ? durationToMs(opts.limit.duration) : RATE_LIMITS[namespace].duration;
  const cost = opts?.cost ?? 1;
  const now = Date.now();
  const windowStart = new Date(Math.floor(now / duration) * duration);
  const expiresAt = new Date(windowStart.getTime() + duration);
  const key = `${namespace}:${identifier}`;

  const [row] = await prisma.$queryRaw<{ count: number; expiresAt: Date }[]>`
    INSERT INTO "RateLimitCounter" ("key", "windowStart", "count", "expiresAt")
    VALUES (${key}, ${windowStart}, ${cost}, ${expiresAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimitCounter"."windowStart" >= EXCLUDED."windowStart" THEN "RateLimitCounter"."count" + EXCLUDED."count"
        ELSE EXCLUDED."count"
      END,
      "windowStart" = GREATEST("RateLimitCounter"."windowStart", EXCLUDED."windowStart"),
      "expiresAt" = GREATEST("RateLimitCounter"."expiresAt", EXCLUDED."expiresAt")
    RETURNING "count", "expiresAt"`;

  if (Math.random() < STALE_ROW_CLEANUP_PROBABILITY) {
    prisma.rateLimitCounter
      .deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
      .catch((err: Error) => {
        log.error("Failed to delete expired rate limit rows", { error: err.message });
      });
  }

  return {
    success: row.count <= limit,
    limit,
    remaining: Math.max(0, limit - row.count),
    reset: new Date(row.expiresAt).getTime(),
  };
}

function createUnkeyLimiter(rootKey: string, namespace: RateLimitingType) {
  const fallback = (identifier: string) => {
    log.error("Unkey rate limiter timed out, falling back to database", { identifier, namespace });
    return limitWithDatabase(namespace, identifier);
  };
  const onError = (err: Error, identifier: string) => {
    log.error("Unkey rate limiter encountered unknown error, falling back to database", {
      error: err.message,
      stack: err.stack,
      identifier,
      namespace,
      timestamp: new Date().toISOString(),
    });
    return limitWithDatabase(namespace, identifier);
  };
  return new Ratelimit({
    rootKey,
    namespace,
    ...RATE_LIMITS[namespace],
    timeout: { fallback, ms: 5000 },
    onError,
  });
}

let warned = false;

export function rateLimiter() {
  const { UNKEY_ROOT_KEY } = process.env;

  if (!UNKEY_ROOT_KEY && !warned) {
    log.warn("UNKEY_ROOT_KEY is not set; using the database rate limiter.");
    warned = true;
  }

  const limitIn = (namespace: RateLimitingType, identifier: string, opts?: LimitOptions) =>
    UNKEY_ROOT_KEY
      ? createUnkeyLimiter(UNKEY_ROOT_KEY, namespace).limit(identifier, opts)
      : limitWithDatabase(namespace, identifier, opts);

  async function rateLimit({ rateLimitingType = "core", identifier, opts }: RateLimitHelper) {
    if (isIpInBanListString(identifier)) {
      return await limitIn("forcedSlowMode", identifier, opts);
    }

    return await limitIn(rateLimitingType, identifier, opts);
  }

  return rateLimit;
}
