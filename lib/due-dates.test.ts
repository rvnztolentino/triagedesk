import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DUE_HOURS, isOverdue, nextTicketDueAt, ticketDueAt } from "./due-dates";
import { priorities } from "./schema";

const created = "2026-06-01T09:00:00.000Z";
const hoursAfter = (hours: number) => new Date(new Date(created).getTime() + hours * 60 * 60 * 1000).toISOString();

const medium = { status: "open" as const, priority: "medium" as const, createdAt: created, dueAt: hoursAfter(72) };

describe("ticket due dates", () => {
  it("gives each priority its own window, shorter as urgency rises", () => {
    expect(priorities.map((priority) => DUE_HOURS[priority])).toEqual([168, 72, 24, 4]);
    expect(ticketDueAt("critical", created)).toBe(hoursAfter(4));
  });

  // Existing tickets and demos get theirs from SQL.
  it("uses the same windows in SQL", () => {
    const schemaSql = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
    const body = schemaSql.slice(schemaSql.indexOf("create or replace function ticket_due_interval("));
    for (const priority of ["critical", "high", "medium"] as const) {
      expect(body).toContain(`when '${priority}' then interval '${DUE_HOURS[priority]} hours'`);
    }
    expect(body).toContain(`else interval '${DUE_HOURS.low} hours'`);
  });

  it("stays the same when neither the priority nor whether it is finished changes", () => {
    expect(nextTicketDueAt(medium, { status: "in-progress", priority: "medium" }, hoursAfter(50))).toBe(medium.dueAt);
  });

  it("gives a raised ticket the new window from now, so an old one is not instantly overdue", () => {
    expect(nextTicketDueAt({ ...medium, dueAt: hoursAfter(500) }, { status: "open", priority: "critical" }, hoursAfter(120))).toBe(hoursAfter(124));
  });

  it("never gives a raised ticket more time", () => {
    expect(nextTicketDueAt(medium, { status: "open", priority: "high" }, hoursAfter(60))).toBe(medium.dueAt);
    // Already overdue stays overdue.
    expect(nextTicketDueAt(medium, { status: "open", priority: "critical" }, hoursAfter(100))).toBe(medium.dueAt);
  });

  it("gives a lowered ticket its full window, and never less time", () => {
    expect(nextTicketDueAt(medium, { status: "open", priority: "low" }, hoursAfter(10))).toBe(hoursAfter(168));
    // Reopened late, so its date is already past what the lower priority would give.
    expect(nextTicketDueAt({ ...medium, dueAt: hoursAfter(400) }, { status: "open", priority: "low" }, hoursAfter(350))).toBe(hoursAfter(400));
  });

  it("restarts when a ticket is reopened, at its new priority", () => {
    for (const status of ["resolved", "closed"] as const) {
      expect(nextTicketDueAt({ ...medium, status }, { status: "open", priority: "high" }, hoursAfter(300))).toBe(hoursAfter(324));
    }
  });

  it("keeps the date a finished ticket was working toward", () => {
    expect(nextTicketDueAt(medium, { status: "resolved", priority: "critical" }, hoursAfter(10))).toBe(medium.dueAt);
  });

  it("adds one when an older ticket's priority changes", () => {
    expect(nextTicketDueAt({ ...medium, dueAt: undefined }, { status: "open", priority: "low" }, hoursAfter(10))).toBe(hoursAfter(178));
  });

  // Postgres returns "+00:00" where JavaScript writes "Z".
  it("compares times, not text", () => {
    const dueAt = "2026-06-04T09:00:00+00:00";
    expect(nextTicketDueAt({ ...medium, dueAt }, { status: "open", priority: "high" }, hoursAfter(60))).toBe(dueAt);
  });

  it("is overdue only while active, with a date in the past", () => {
    const now = new Date(hoursAfter(80)).getTime();
    expect(isOverdue(medium, now)).toBe(true);
    expect(isOverdue({ ...medium, status: "resolved" }, now)).toBe(false);
    expect(isOverdue({ ...medium, dueAt: hoursAfter(90) }, now)).toBe(false);
    expect(isOverdue({ status: "open" }, now)).toBe(false);
  });
});
