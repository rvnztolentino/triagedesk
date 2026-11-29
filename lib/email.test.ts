import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const after = vi.fn();
const enforceRateLimit = vi.fn();
const captureOperationalError = vi.fn();
vi.mock("next/server", () => ({ after: (task: unknown) => after(task) }));
vi.mock("@/lib/security", () => ({ enforceRateLimit: (input: unknown) => enforceRateLimit(input) }));
vi.mock("@/lib/monitoring", () => ({ captureOperationalError: (...args: unknown[]) => captureOperationalError(...args) }));

type Row = Record<string, unknown>;
let members: Row[];
const filters: Row = {};
const query = {
  select: () => query,
  eq: (column: string, value: unknown) => {
    filters[column] = value;
    return query;
  },
  in: (column: string, value: unknown) => {
    filters[column] = value;
    return Promise.resolve({ data: members, error: null });
  },
};
const client = { from: () => query } as unknown as SupabaseClient;

const member = (email: string, profile: Row = {}, workspace: Row = {}) => ({
  user_profiles: { email, is_demo: false, ...profile },
  workspaces: { slug: "acme", is_demo: false, ...workspace },
});
const hazard = (userId: string) => ({ workspaceId: "ws-1", userId, type: "request_hazard" as const, link: "/tickets/TRG-7" });
const ok = () => new Response("{}", { status: 200 });
const fetchMock = vi.fn<typeof fetch>();
const sent = (call = 0) => JSON.parse(String(fetchMock.mock.calls[call][1]?.body)) as { from: string; to: string[]; subject: string; text: string }[];
const headers = (call = 0) => fetchMock.mock.calls[call][1]?.headers as Record<string, string>;

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "test-key");
  vi.stubEnv("EMAIL_FROM", "TriageDesk <notifications@example.com>");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://desk.example.com/");
  vi.stubGlobal("fetch", fetchMock);
  members = [member("ana@example.com"), member("ben@example.com")];
  fetchMock.mockReset().mockImplementation(async () => ok());
  after.mockReset();
  enforceRateLimit.mockReset().mockResolvedValue(undefined);
  captureOperationalError.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("turning email on", () => {
  it.each(["RESEND_API_KEY", "EMAIL_FROM", "NEXT_PUBLIC_SITE_URL"])("stays off without %s", async (name) => {
    vi.stubEnv(name, "");
    const { isEmailConfigured, scheduleNotificationEmails, sendNotificationEmails } = await import("./email");

    expect(isEmailConfigured()).toBe(false);
    scheduleNotificationEmails(client, [hazard("u1")]);
    await sendNotificationEmails(client, [hazard("u1")]);
    expect(after).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays off when the site address is not a full URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "desk.example.com");
    const { isEmailConfigured } = await import("./email");
    expect(isEmailConfigured()).toBe(false);
  });

  it("sends after the response, and only for the chosen types", async () => {
    const { scheduleNotificationEmails } = await import("./email");

    scheduleNotificationEmails(client, []);
    scheduleNotificationEmails(client, [{ ...hazard("u1"), type: "request_message" }]);
    expect(after).not.toHaveBeenCalled();

    for (const type of ["request_approved", "request_rejected", "request_info_requested", "request_hazard"] as const) {
      scheduleNotificationEmails(client, [{ ...hazard("u1"), type }]);
    }
    expect(after).toHaveBeenCalledTimes(4);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never throws into the action that triggered it", async () => {
    after.mockImplementation(() => {
      throw new Error("outside a request");
    });
    const { scheduleNotificationEmails } = await import("./email");

    expect(() => scheduleNotificationEmails(client, [hazard("u1")])).not.toThrow();
    expect(captureOperationalError).toHaveBeenCalledTimes(1);
  });
});

describe("what an email contains", () => {
  it("sends one email each, with fixed text and a link to the right workspace", async () => {
    const { sendNotificationEmails } = await import("./email");
    await sendNotificationEmails(client, [hazard("u1"), hazard("u2")]);

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.resend.com/emails/batch");
    expect(sent().map((email) => email.to)).toEqual([["ana@example.com"], ["ben@example.com"]]);
    expect(sent()[0]).toMatchObject({ from: "TriageDesk <notifications@example.com>", subject: "Possible safety hazard (TRG-7)" });
    expect(sent()[0].text).toContain("\nhttps://desk.example.com/w/acme/tickets/TRG-7\n");
    expect(headers()["User-Agent"]).toBeTruthy();
  });

  // A display name set to a link must never be sent from this app's domain.
  it("leaves out everything users can write", async () => {
    const { sendNotificationEmails } = await import("./email");
    const userText = { title: "EVIL title", body: "EVIL body", actor: "EVIL https://evil.example" };
    await sendNotificationEmails(client, [{ ...hazard("u1"), ...userText }]);

    expect(JSON.stringify(sent())).not.toMatch(/evil/i);
  });
});

describe("who gets an email", () => {
  it("looks up current members of that workspace only", async () => {
    const { sendNotificationEmails } = await import("./email");
    await sendNotificationEmails(client, [hazard("u1"), hazard("u2")]);
    expect(filters).toEqual({ workspace_id: "ws-1", user_id: ["u1", "u2"] });

    members = [];
    fetchMock.mockClear();
    await sendNotificationEmails(client, [hazard("left-the-workspace")]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never sends to demo workspaces or demo profiles", async () => {
    const { sendNotificationEmails } = await import("./email");

    members = [member("ana@example.com", {}, { is_demo: true })];
    await sendNotificationEmails(client, [hazard("u1")]);
    members = [member("demo-1@demo.invalid", { is_demo: true })];
    await sendNotificationEmails(client, [hazard("u1")]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("limits and failures", () => {
  it("counts each recipient, and gives hazards their own limits", async () => {
    const { sendNotificationEmails } = await import("./email");

    await sendNotificationEmails(client, [hazard("u1"), hazard("u2")]);
    await sendNotificationEmails(client, [{ ...hazard("u1"), type: "request_approved" }]);
    expect(enforceRateLimit.mock.calls.map(([input]) => [input.scope, input.limit, input.incrementBy])).toEqual([
      ["email_hazard_record_hour", 3, undefined],
      ["email_hazard_workspace_day", 100, 2],
      ["email_workspace_day", 50, 2],
    ]);
  });

  it("sends nothing past a limit, and reports it", async () => {
    enforceRateLimit.mockRejectedValue(new Error("limit"));
    const { sendNotificationEmails } = await import("./email");

    await expect(sendNotificationEmails(client, [hazard("u1")])).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(captureOperationalError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a server error", async () => new Response("", { status: 503 })],
    ["a dropped connection", async () => Promise.reject(new TypeError("fetch failed"))],
  ])("retries once after %s, without risking a second copy", async (_name, failure) => {
    fetchMock.mockImplementationOnce(failure);
    const { sendNotificationEmails } = await import("./email");
    await sendNotificationEmails(client, [hazard("u1")]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headers(0)["Idempotency-Key"]).toBe(headers(1)["Idempotency-Key"]);
    expect(captureOperationalError).not.toHaveBeenCalled();
  });

  it("stops after two attempts, uses a new key for each send, and never throws", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 500 }));
    const { sendNotificationEmails } = await import("./email");

    await sendNotificationEmails(client, [hazard("u1")]);
    await sendNotificationEmails(client, [hazard("u1")]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(headers(0)["Idempotency-Key"]).not.toBe(headers(2)["Idempotency-Key"]);
  });

  it.each([401, 403, 422, 429])("does not retry a %i, and keeps addresses and the key out of the log", async (status) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ message: "Invalid to: ana@example.com" }), { status }));
    const { sendNotificationEmails } = await import("./email");
    await sendNotificationEmails(client, [hazard("u1")]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [error, context] = captureOperationalError.mock.calls[0];
    expect(`${error} ${JSON.stringify(context)}`).toContain(String(status));
    expect(`${error} ${JSON.stringify(context)}`).not.toMatch(/ana@example|test-key/);
  });
});

describe("email setup", () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("still tries email when the in-app notification fails", () => {
    const notifications = source("./notifications.ts");
    const insert = notifications.slice(notifications.indexOf("async function insertNotifications("), notifications.indexOf("async function getWorkspaceMemberUserIds("));
    expect(insert.indexOf("scheduleNotificationEmails(client, inputs);")).toBeGreaterThan(insert.indexOf('area: "notifications_insert"'));
  });

  it("keeps the key on the server and tells people what Resend receives", () => {
    expect(source("../.env.example")).toContain("\nRESEND_API_KEY=\nEMAIL_FROM=\n");
    expect(source("./email.ts")).not.toMatch(/NEXT_PUBLIC_(RESEND|EMAIL)/);
    expect(source("../README.md")).toContain("Emails never include names or messages, and demos never send any.");
  });
});
