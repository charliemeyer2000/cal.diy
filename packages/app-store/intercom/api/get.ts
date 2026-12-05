import { WEBAPP_URL } from "@calcom/lib/constants";
import type { NextApiRequest, NextApiResponse } from "next";

const BOOKING_PATH_REGEX = /^[A-Za-z0-9._~%+-]+(?:\/[A-Za-z0-9._~%+-]+)*\/?$/;

type EmbedTarget = { origin: string; calLink: string } | { error: string };

function resolveEmbedTarget(url: string): EmbedTarget {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url, WEBAPP_URL);
  } catch {
    return { error: "Invalid URL format" };
  }

  let origin = WEBAPP_URL;
  if (/^https?:\/\//i.test(url)) {
    const hostname = parsedUrl.hostname.toLowerCase();
    if (hostname !== "cal.com" && !hostname.endsWith(".cal.com")) {
      return { error: "URL must be for cal.com or a subdomain of cal.com" };
    }
    origin = parsedUrl.origin;
  } else if (parsedUrl.origin !== new URL(WEBAPP_URL).origin) {
    return { error: "URL must be a relative booking path" };
  }

  const bookingPath = parsedUrl.pathname.substring(1);
  if (!BOOKING_PATH_REGEX.test(bookingPath)) {
    return { error: "URL must point to a booking page" };
  }

  return { origin, calLink: bookingPath + parsedUrl.search };
}

// JSON alone is not safe inside <script>: "</script>" ends the element and U+2028/U+2029 break older JS parsers.
function toInlineScriptString(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === "POST") {
    const { url } = req.query;

    if (!url) return res.status(400).json({ message: "Missing URL in query parameters" });
    if (typeof url !== "string") return res.status(400).json({ message: "Expected a single URL" });

    const target = resolveEmbedTarget(url);
    if ("error" in target) return res.status(400).json({ message: target.error });

    res.setHeader("Content-Type", "text/html");

    // Generate HTML with embedded Cal component
    const htmlResponse = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Cal.diy</title>
          <meta charset="UTF-8" />
          <script src="https://s3.amazonaws.com/intercom-sheets.com/messenger-sheet-library.latest.js"></script>
        </head>

        <body>
          <!-- Cal inline embed code begins -->
          <div style="width: 100%; height: 100%; overflow: auto" id="my-cal-inline"></div>
          <script type="text/javascript">
            (function (C, A, L) {
              let p = function (a, ar) { a.q.push(ar); };
              let d = C.document;
              C.Cal =
                C.Cal ||
                function () {
                  let cal = C.Cal;
                  let ar = arguments;
                  if (!cal.loaded) {
                    cal.ns = {};
                    cal.q = cal.q || [];
                    d.head.appendChild(d.createElement("script")).src = A;
                    cal.loaded = true;
                  }
                  if (ar[0] === L) {
                    const api = function () { p(api, arguments); };
                    const namespace = ar[1];
                    api.q = api.q || [];
                    if (typeof namespace === "string") {
                      cal.ns[namespace] = cal.ns[namespace] || api;
                      p(cal.ns[namespace], ar);
                      p(cal, ["initNamespace", namespace]);
                    } else p(cal, ar);
                    return;
                  }
                  p(cal, ar);
                };
            })(window, "https://app.cal.com/embed/embed.js", "init");

            Cal("init", { origin: ${toInlineScriptString(target.origin)} });

            Cal("inline", {
              elementOrSelector: "#my-cal-inline",
              calLink: ${toInlineScriptString(target.calLink)},
              config: {
                theme: "light",
              },
            });
           
           Cal("on", {
              action: "bookingSuccessful",
              callback: (e) => {
                console.log("bookingSuccessful", e)
                try { 
                  INTERCOM_MESSENGER_SHEET_LIBRARY.submitSheet(e.detail.data)
                } catch(error) {
                  console.log("Error Intercom sheet", error)
                }
              }
            });

          </script>
          <!-- Cal inline embed code ends -->
        </body>
      </html>
    `;

    res.status(200).send(htmlResponse);
  } else {
    res.status(405).end(); // Method Not Allowed
  }
}
