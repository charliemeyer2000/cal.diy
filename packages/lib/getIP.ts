import process from "node:process";
import type { NextApiRequest } from "next";
import z from "zod";
import logger from "./logger";

export function parseIpFromHeaders(value: string | string[]) {
  return Array.isArray(value) ? value[0] : value.split(",")[0];
}

const CLOUDFLARE_IP_HEADERS = ["cf-connecting-ip", "true-client-ip"] as const;
const PROXY_IP_HEADERS = ["x-forwarded-for", "x-real-ip"] as const;

/**
 * Tries to extract IP address from a request.
 *
 * `x-forwarded-for` and `x-real-ip` are overwritten by Vercel with the connecting IP, so clients
 * cannot forge them. Cloudflare's `cf-connecting-ip` and `true-client-ip` are only trustworthy when
 * Cloudflare actually sits in front of the app; otherwise they pass through from the client and would
 * let anyone pick a fresh IP per request. Set `TRUST_CLOUDFLARE_IP_HEADERS=1` only behind Cloudflare.
 *
 * @see https://vercel.com/docs/headers/request-headers#x-forwarded-for
 **/
export default function getIP(request: Request | Pick<NextApiRequest, "headers">) {
  const headers =
    process.env.TRUST_CLOUDFLARE_IP_HEADERS === "1"
      ? [...CLOUDFLARE_IP_HEADERS, ...PROXY_IP_HEADERS]
      : PROXY_IP_HEADERS;

  for (const header of headers) {
    const value = request instanceof Request ? request.headers.get(header) : request.headers[header];
    if (value) {
      return parseIpFromHeaders(value);
    }
  }

  return "127.0.0.1";
}

const banlistSchema = z.array(z.string());

export function isIpInBanlist(request: Request | NextApiRequest) {
  const IP = getIP(request);
  const rawBanListJson = process.env.IP_BANLIST || "[]";
  const banList = banlistSchema.parse(JSON.parse(rawBanListJson));
  if (banList.includes(IP)) {
    logger.warn(`Found banned IP: ${IP} in IP_BANLIST`);
    return true;
  }
  return false;
}

export function isIpInBanListString(identifer: string) {
  const rawBanListJson = process.env.IP_BANLIST || "[]";
  const banList = banlistSchema.parse(JSON.parse(rawBanListJson));
  if (banList.includes(identifer)) {
    logger.warn(`Found banned IP: ${identifer} in IP_BANLIST`);
    return true;
  }
  return false;
}
