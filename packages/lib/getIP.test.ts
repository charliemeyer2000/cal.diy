import type { NextApiRequest } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import getIP, { parseIpFromHeaders } from "./getIP";

function buildRequest(headers: Record<string, string>): Request {
  return new Request("https://example.com", { headers });
}

function buildNextApiRequest(headers: Record<string, string | string[]>): NextApiRequest {
  return { headers } as unknown as NextApiRequest;
}

describe("parseIpFromHeaders", () => {
  it("returns the first IP from a comma-separated string", () => {
    expect(parseIpFromHeaders("1.2.3.4, 5.6.7.8")).toBe("1.2.3.4");
  });

  it("returns the single IP when there is no comma", () => {
    expect(parseIpFromHeaders("1.2.3.4")).toBe("1.2.3.4");
  });

  it("returns the first element when given an array", () => {
    expect(parseIpFromHeaders(["1.2.3.4", "5.6.7.8"])).toBe("1.2.3.4");
  });
});

describe("getIP", () => {
  const spoofed = {
    "cf-connecting-ip": "1.1.1.1",
    "true-client-ip": "2.2.2.2",
    "x-forwarded-for": "3.3.3.3",
    "x-real-ip": "4.4.4.4",
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe.each([
    ["Web Request", buildRequest],
    ["NextApiRequest", buildNextApiRequest],
  ])("with %s", (_name, build) => {
    describe("without TRUST_CLOUDFLARE_IP_HEADERS", () => {
      it("ignores client-supplied cf-connecting-ip and true-client-ip", () => {
        expect(getIP(build(spoofed))).toBe("3.3.3.3");
      });

      it("does not let cf-connecting-ip or true-client-ip alone set the IP", () => {
        expect(getIP(build({ "cf-connecting-ip": "1.1.1.1" }))).toBe("127.0.0.1");
        expect(getIP(build({ "true-client-ip": "2.2.2.2" }))).toBe("127.0.0.1");
      });

      it("uses the first IP of x-forwarded-for", () => {
        expect(getIP(build({ "x-forwarded-for": "3.3.3.3, 10.0.0.1", "x-real-ip": "4.4.4.4" }))).toBe(
          "3.3.3.3"
        );
      });

      it("falls back to x-real-ip", () => {
        expect(getIP(build({ "x-real-ip": "4.4.4.4" }))).toBe("4.4.4.4");
      });

      it("returns 127.0.0.1 when no IP headers are present", () => {
        expect(getIP(build({}))).toBe("127.0.0.1");
      });
    });

    describe("with TRUST_CLOUDFLARE_IP_HEADERS=1", () => {
      beforeEach(() => {
        vi.stubEnv("TRUST_CLOUDFLARE_IP_HEADERS", "1");
      });

      it("prefers cf-connecting-ip over other headers", () => {
        expect(getIP(build(spoofed))).toBe("1.1.1.1");
      });

      it("falls back to true-client-ip when cf-connecting-ip is absent", () => {
        expect(getIP(build({ "true-client-ip": "2.2.2.2", "x-forwarded-for": "3.3.3.3" }))).toBe("2.2.2.2");
      });

      it("falls back to x-forwarded-for when Cloudflare headers are absent", () => {
        expect(getIP(build({ "x-forwarded-for": "3.3.3.3", "x-real-ip": "4.4.4.4" }))).toBe("3.3.3.3");
      });
    });
  });

  it("handles array header values (NextApiRequest)", () => {
    expect(getIP(buildNextApiRequest({ "x-forwarded-for": ["5.5.5.5", "6.6.6.6"] }))).toBe("5.5.5.5");
  });
});
