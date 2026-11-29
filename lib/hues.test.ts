import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { priorities, userRoles } from "@/lib/schema";
import { priorityHue, roleHue } from "@/lib/hues";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("semantic hues", () => {
  it("maps every priority and role to a hue", () => {
    for (const value of priorities) expect(priorityHue(value)).toBeTruthy();
    for (const value of userRoles) expect(roleHue(value)).toBeTruthy();
  });

  it("escalates priority from gray to red", () => {
    expect(priorityHue("low")).toBe("neutral");
    expect(priorityHue("medium")).toBe("info");
    expect(priorityHue("high")).toBe("warn");
    expect(priorityHue("critical")).toBe("danger");
  });

  it("falls back to neutral for an unknown stored value", () => {
    expect(priorityHue("urgent")).toBe("neutral");
    expect(roleHue("")).toBe("neutral");
  });

  // Priority is the one colored badge in a row; status badges stay gray so
  // they never compete with it.
  it("keeps every status badge neutral", () => {
    const files = [
      "../app/requests/page.tsx",
      "../app/submit/confirm/page.tsx",
      "../app/tickets/page.tsx",
      "../app/tickets/[id]/page.tsx",
      "../app/review/[id]/page.tsx",
      "../components/duplicate-review-form.tsx",
    ];
    for (const file of files) {
      const code = source(file);
      expect(code).not.toMatch(/data-hue=\{(ticket|request)StatusHue/);
      expect(code).not.toContain("ticketStatusBadgeClass");
    }
  });
});
