import { getServerSession } from "@calcom/features/auth/lib/getServerSession";
import { UserPermissionRole } from "@calcom/prisma/enums";
import { buildLegacyRequest } from "@lib/buildLegacyCtx";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

/**
 * Layouts and pages render in parallel in the App Router, so a redirect in the admin layout
 * does not stop a page (or its generateMetadata) from loading and serializing data.
 * Every admin page that reads data must call this before touching it.
 */
export async function requireAdminSession() {
  const session = await getServerSession({ req: buildLegacyRequest(await headers(), await cookies()) });

  if (session?.user?.role !== UserPermissionRole.ADMIN) {
    redirect("/settings/my-account/profile");
  }

  return session;
}
