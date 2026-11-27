import type { Priority, UserRole } from "@/lib/schema";

// The one place that decides which color a domain value gets. Each hue keeps
// a single meaning everywhere (see the semantic hue block in app/globals.css).
// Status badges (ticket and request) are always neutral: in a row of badges,
// priority is the one that carries color, so the eye lands on urgency first.
// Client-safe: type-only imports, no server code.

export type Hue = "neutral" | "info" | "warn" | "danger" | "active" | "done";

export const PRIORITY_HUE: Record<Priority, Hue> = {
  low: "neutral",
  medium: "info",
  high: "warn",
  critical: "danger",
};

export const ROLE_HUE: Record<UserRole, Hue> = {
  owner: "active",
  admin: "info",
  requester: "neutral",
};

// Lookups that tolerate an unknown stored value (a row written before an enum
// changed) by falling back to neutral rather than rendering an empty color.
export const priorityHue = (value: string): Hue => PRIORITY_HUE[value as Priority] ?? "neutral";
export const roleHue = (value: string): Hue => ROLE_HUE[value as UserRole] ?? "neutral";
