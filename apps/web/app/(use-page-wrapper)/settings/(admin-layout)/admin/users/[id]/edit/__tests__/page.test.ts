import { UserPermissionRole } from "@calcom/prisma/enums";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetServerSession, mockAdminFindById, mockRedirect } = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockAdminFindById: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
  cookies: vi.fn().mockResolvedValue({ getAll: () => [] }),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("@lib/buildLegacyCtx", () => ({ buildLegacyRequest: vi.fn() }));

vi.mock("@calcom/features/auth/lib/getServerSession", () => ({
  getServerSession: mockGetServerSession,
}));

vi.mock("@calcom/features/users/repositories/UserRepository", () => ({
  UserRepository: vi.fn().mockImplementation(function () {
    return { adminFindById: mockAdminFindById };
  }),
}));

vi.mock("@calcom/prisma", () => ({ prisma: {} }));

vi.mock("@calcom/features/settings/appDir/SettingsHeader", () => ({ default: () => null }));

vi.mock("@calcom/web/modules/users/views/users-edit-view", () => ({ UsersEditView: () => null }));

vi.mock("app/_utils", () => ({
  _generateMetadata: vi.fn().mockResolvedValue({}),
  getTranslate: vi.fn().mockResolvedValue((key: string) => key),
}));

import Page, { generateMetadata } from "../page";

const params = { id: "1" };

describe("admin edit user page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminFindById.mockResolvedValue({ id: 1, username: "admin" });
  });

  describe.each([
    ["anonymous", null],
    ["non-admin", { user: { id: 2, role: UserPermissionRole.USER } }],
    ["inactive admin", { user: { id: 3, role: "INACTIVE_ADMIN" } }],
  ])("%s caller", (_label, session) => {
    beforeEach(() => {
      mockGetServerSession.mockResolvedValue(session);
    });

    it("redirects before the page loads the user", async () => {
      await expect(Page({ params })).rejects.toThrow("NEXT_REDIRECT:/settings/my-account/profile");
      expect(mockAdminFindById).not.toHaveBeenCalled();
    });

    it("redirects before generateMetadata loads the user", async () => {
      await expect(generateMetadata({ params })).rejects.toThrow(
        "NEXT_REDIRECT:/settings/my-account/profile"
      );
      expect(mockAdminFindById).not.toHaveBeenCalled();
    });
  });

  describe("admin caller", () => {
    beforeEach(() => {
      mockGetServerSession.mockResolvedValue({ user: { id: 1, role: UserPermissionRole.ADMIN } });
    });

    it("loads the user for the page", async () => {
      await Page({ params });
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockAdminFindById).toHaveBeenCalledWith(1);
    });

    it("loads the user for generateMetadata", async () => {
      await generateMetadata({ params });
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockAdminFindById).toHaveBeenCalledWith(1);
    });
  });
});
