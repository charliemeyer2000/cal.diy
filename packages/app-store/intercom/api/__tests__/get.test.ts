import type { NextApiRequest, NextApiResponse } from "next";
import { describe, expect, it, vi } from "vitest";

vi.mock("@calcom/lib/constants", () => ({
  WEBAPP_URL: "https://calendar.example.com",
}));

import handler from "../get";

type CapturedResponse = { statusCode: number; body: unknown };

async function callHandler(url: string | string[] | undefined): Promise<CapturedResponse> {
  const captured: CapturedResponse = { statusCode: 200, body: undefined };
  const res = {
    setHeader: vi.fn(),
    status(code: number) {
      captured.statusCode = code;
      return res;
    },
    json(body: unknown) {
      captured.body = body;
      return res;
    },
    send(body: unknown) {
      captured.body = body;
      return res;
    },
    end() {
      return res;
    },
  };
  const req = { method: "POST", query: url === undefined ? {} : { url } };
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return captured;
}

function runInlineScript(html: string) {
  const scripts = [...html.matchAll(/<script type="text\/javascript">([\s\S]*?)<\/script>/g)];
  expect(scripts).toHaveLength(1);
  const cal = vi.fn();
  const alert = vi.fn();
  new Function("window", "Cal", "alert", scripts[0][1])({ document: {} }, cal, alert);
  const callArgs = (action: string) => cal.mock.calls.find(([name]) => name === action)?.[1];
  return { cal, alert, callArgs };
}

describe("Intercom sheet endpoint (POST /api/integrations/intercom/get)", () => {
  it("rejects a url that tries to break out of the inline script string", async () => {
    const payload = 'x"});alert(document.domain);Cal("inline",{calLink:"';

    const response = await callHandler(payload);

    expect(response.statusCode).toBe(400);
    expect(String(response.body)).not.toContain("alert(document.domain)");
  });

  it("encodes a booking path so quotes, </script> and line separators cannot run as code", async () => {
    const response = await callHandler('charlie/30min?name=a"b</script><script>alert(1)</script>\u2028');

    expect(response.statusCode).toBe(200);
    const html = String(response.body);
    expect(html.match(/<\/script>/gi)).toHaveLength(2);
    const { alert, callArgs } = runInlineScript(html);
    expect(alert).not.toHaveBeenCalled();
    expect(callArgs("init")).toEqual({ origin: "https://calendar.example.com" });
    const calLink = callArgs("inline").calLink as string;
    expect(calLink.startsWith("charlie/30min?name=")).toBe(true);
    expect(calLink).not.toMatch(/["<>\u2028]/);
  });

  it("embeds a relative booking path on the web app origin", async () => {
    const response = await callHandler("charlie/30min");

    expect(response.statusCode).toBe(200);
    const { callArgs } = runInlineScript(String(response.body));
    expect(callArgs("init")).toEqual({ origin: "https://calendar.example.com" });
    expect(callArgs("inline").calLink).toBe("charlie/30min");
  });

  it("embeds a cal.com booking url with the cal.com origin", async () => {
    const response = await callHandler("https://cal.com/charlie/30min?month=2026-12");

    expect(response.statusCode).toBe(200);
    const { callArgs } = runInlineScript(String(response.body));
    expect(callArgs("init")).toEqual({ origin: "https://cal.com" });
    expect(callArgs("inline").calLink).toBe("charlie/30min?month=2026-12");
  });

  it.each([
    ["an absolute url on another host", "https://evil.example/charlie"],
    ["a protocol-relative url", "//evil.example/charlie"],
    ["a backslash host url", "\\\\evil.example/charlie"],
    ["a javascript: url", "javascript:alert(1)"],
    ["a path with script syntax", "charlie/30min);alert(1"],
    ["the site root", "/"],
  ])("rejects %s", async (_label, url) => {
    const response = await callHandler(url);

    expect(response.statusCode).toBe(400);
  });

  it("rejects a missing or repeated url parameter", async () => {
    expect((await callHandler(undefined)).statusCode).toBe(400);
    expect((await callHandler(["charlie/30min", "x"])).statusCode).toBe(400);
  });
});
