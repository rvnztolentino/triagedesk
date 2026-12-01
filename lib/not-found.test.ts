import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceAccessError } from "./errors";

let client: SupabaseClient;

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdminClient: () => client,
  requireSupabaseAdminClient: () => client,
  getRuntimeSetupStatus: () => ({ missing: [] }),
  requestAttachmentBucket: () => "attachments",
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: "clerk-1" }),
  clerkClient: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  },
}));

type Result = { data: unknown; error: { message: string } | null };

// Answers the profile lookup with a signed-in user and the membership lookup with
// whatever the test is about.
function stubClient(membership: Result) {
  const profile: Result = {
    data: {
      id: "profile-1",
      clerk_user_id: "clerk-1",
      email: "member@example.com",
      display_name: "Member",
      role: "requester",
    },
    error: null,
  };
  const from = (table: string) => {
    const result = table === "workspace_members" ? membership : profile;
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = () => builder;
    builder.maybeSingle = async () => result;
    return builder;
  };
  client = { from } as unknown as SupabaseClient;
}

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("workspace access on a page", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  // The query joins through the membership, so "no such workspace" and "not a member"
  // both come back as no row. They have to produce the same answer.
  it("answers 404 when there is no membership row", async () => {
    stubClient({ data: null, error: null });
    const { requireWorkspaceUser } = await import("./auth");

    await expect(requireWorkspaceUser("someone-elses")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("does not disguise a database failure as a 404", async () => {
    stubClient({ data: null, error: { message: "connection lost" } });
    const { requireWorkspaceUser } = await import("./auth");

    await expect(requireWorkspaceUser("my-workspace")).rejects.toThrow("Get workspace access failed: connection lost");
  });

  it("lets a member through", async () => {
    stubClient({ data: { role: "admin", workspaces: { id: "ws-1", slug: "my-workspace" } }, error: null });
    const { requireWorkspaceUser } = await import("./auth");

    const access = await requireWorkspaceUser("my-workspace");
    expect(access.workspace.slug).toBe("my-workspace");
    expect(access.membership.role).toBe("admin");
  });

  it("keeps the access error message generic", () => {
    expect(new WorkspaceAccessError().message).toBe("Workspace access is required.");
  });

  it("treats a missing workspace and a missing membership alike on the workspace page", () => {
    const pageSource = source("../app/w/[workspaceSlug]/page.tsx");
    expect(pageSource).toContain("if (!workspace) notFound();");
    expect(pageSource).toContain("if (!membership) notFound();");
  });
});

describe("not found pages", () => {
  it("picks the page by whether the visitor is signed in and stays out of search", () => {
    const notFoundSource = source("../app/not-found.tsx");
    expect(notFoundSource).toContain("return user ? <WorkspaceNotFound /> : <PublicNotFound />;");
    expect(notFoundSource).toContain("robots: { index: false, follow: false }");
  });

  it("never shows the workspace shell to a signed-out visitor", () => {
    expect(source("../components/app-layout.tsx")).toContain("if (isStandalonePage || !currentUser) {");
  });

  // Next builds a notFound() page in the browser, where the inline theme script does
  // not run. Without this the page falls back to dark while the switch says light.
  it("restores the saved theme when the inline script did not run", () => {
    expect(source("../app/layout.tsx")).toContain("<ThemeSync />");
    expect(source("../components/theme-controls.tsx")).toContain(
      "if (!root.dataset.theme) root.dataset.theme = themeSnapshot();"
    );
  });
});
