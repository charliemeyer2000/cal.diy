import { HttpError } from "@calcom/lib/http-error";
import type { NextApiRequest } from "next";

export function getApiKeyFromQuery(query: NextApiRequest["query"]): string | undefined {
  const { apiKey } = query;
  if (apiKey === undefined || typeof apiKey === "string") return apiKey;
  throw new HttpError({ statusCode: 400, message: "apiKey must be provided at most once" });
}
