import { requireAdminSession } from "@lib/requireAdminSession";
import React from "react";
import SettingsLayoutAppDir from "../(settings-layout)/layout";
import type { AdminLayoutProps } from "./AdminLayoutAppDirClient";
import AdminLayoutAppDirClient from "./AdminLayoutAppDirClient";

type AdminLayoutAppDirProps = Omit<AdminLayoutProps, "userRole">;

export default async function AdminLayoutAppDir(props: AdminLayoutAppDirProps) {
  const session = await requireAdminSession();

  return await SettingsLayoutAppDir({
    children: <AdminLayoutAppDirClient {...props} userRole={session.user.role} />,
  });
}
