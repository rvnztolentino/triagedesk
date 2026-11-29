import { z } from "zod";
import { toTitleCase } from "@/lib/format";
import { containsProfanity } from "@/lib/display-name";

export const priorities = ["low", "medium", "high", "critical"] as const;
export const defaultDepartmentIds = ["it", "facilities", "maintenance", "security", "admin", "clinic"] as const;
export const requestStatuses = ["needs-review", "needs-info", "approved", "rejected", "duplicate"] as const;
// Undecided: waiting on an admin, or on the requester's answer to a question. An admin
// can decide either one.
export const openRequestStatuses = ["needs-review", "needs-info"] as const;
export const ticketStatuses = ["new", "open", "in-progress", "resolved", "closed"] as const;
export const triageSources = ["rules", "groq"] as const;
export const userRoles = ["requester", "admin", "owner"] as const;
export const assignableUserRoles = ["requester", "admin"] as const;
export const notificationTypes = [
  "request_submitted",
  "request_approved",
  "request_rejected",
  "request_duplicate",
  "request_info_requested",
  "request_message",
  "request_hazard",
  "duplicate_status_changed",
  "ticket_status_changed",
  "ticket_assigned",
  "member_joined",
  "member_left",
  "member_removed",
  "member_role_changed",
] as const;

export const prioritySchema = z.enum(priorities);
export const departmentSchema = z.string().trim().min(1);
export const requestStatusSchema = z.enum(requestStatuses);
export const ticketStatusSchema = z.enum(ticketStatuses);
export const triageSourceSchema = z.enum(triageSources);
export const userRoleSchema = z.enum(userRoles);
export const assignableUserRoleSchema = z.enum(assignableUserRoles);

export const requestSubmissionSchema = z.object({
  description: z.string().trim().min(10, "Describe the issue in at least 10 characters.").max(1200, "Keep the description under 1,200 characters."),
  location: z.string().trim().max(160, "Keep the location under 160 characters.").default("").transform(toTitleCase),
  contactName: z.string().trim().max(80, "Keep the contact name under 80 characters.").default("").transform(toTitleCase),
  urgencyNote: z.string().trim().max(400, "Keep the urgency note under 400 characters.").default(""),
});

export const triageDraftSchema = z.object({
  source: triageSourceSchema,
  title: z.string().trim().min(3),
  category: z.string().trim().min(2),
  priority: prioritySchema,
  department: departmentSchema,
  summary: z.string().trim().min(10),
  priorityReasoning: z.string().trim().min(10),
  similarTicketIds: z.array(z.string()).default([]),
});

// A workspace member's user id, or empty for unassigned.
export const assigneeUserIdSchema = z.union([z.literal(""), z.string().uuid()]).default("");

// The triage result the review page was showing. A decision is refused if a newer one
// exists, because that means a reply raised the priority after the page was opened.
const reviewedTriageIdSchema = z.string().min(1, "Reload the page, then try again.");

export const reviewApprovalSchema = z.object({
  requestId: z.string().min(1),
  triageId: reviewedTriageIdSchema,
  title: z.string().trim().min(3).max(160),
  priority: prioritySchema,
  department: departmentSchema,
  assigneeUserId: assigneeUserIdSchema,
  summary: z.string().trim().min(10).max(1200),
  note: z.string().trim().max(2000).default(""),
});

export const requestRejectionSchema = z.object({
  requestId: z.string().min(1),
  triageId: reviewedTriageIdSchema,
  note: z.string().trim().min(1, "Add a note telling the requester why this was rejected.").max(2000, "Keep the note under 2,000 characters."),
});

export const duplicateReviewSchema = z.object({
  requestId: z.string().min(1),
  triageId: reviewedTriageIdSchema,
  duplicateOfTicketId: z.string().min(1, "Choose the ticket this request duplicates."),
});

export const requestMessageSchema = z.object({
  requestId: z.string().min(1),
  body: z.string().trim().min(1, "Write a message first.").max(2000, "Keep the message under 2,000 characters."),
  askForInfo: z.boolean(),
});

export const ticketUpdateSchema = z.object({
  ticketId: z.string().min(1),
  // The ticket's updated_at when the form was rendered. A save is refused if the
  // ticket has changed since, so it can never overwrite a newer edit.
  expectedUpdatedAt: z.string().datetime({ offset: true, message: "Reload the page, then save again." }),
  status: ticketStatusSchema,
  priority: prioritySchema,
  department: departmentSchema,
  assigneeUserId: assigneeUserIdSchema,
  resolutionNotes: z.string().trim().max(4000).default(""),
  note: z.string().trim().max(2000).default(""),
});

export const authCredentialsSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").transform((value) => value.toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters."),
  displayName: z.string().trim().max(80).default(""),
});

export const loginCredentialsSchema = authCredentialsSchema.omit({ displayName: true });

export const userRoleUpdateSchema = z.object({
  userId: z.string().uuid(),
  role: assignableUserRoleSchema,
});

export const workspaceSlugSchema = z
  .string()
  .trim()
  .min(3)
  .max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and single hyphens.");

export const workspaceInviteCodeSchema = z
  .string()
  .trim()
  .min(6)
  .max(80)
  .regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, "Use letters, numbers, and single hyphens.");

export const workspaceInviteInputSchema = z.string().trim().min(6).max(500);

export const workspaceNameSchema = z
  .string()
  .trim()
  .min(2, "Workspace name is required.")
  .max(80)
  .refine((value) => !containsProfanity(value), "Choose a different workspace name.");

export const workspaceCreateSchema = z.object({
  name: workspaceNameSchema,
});

export const workspaceJoinSchema = z.object({
  workspaceSlug: workspaceSlugSchema,
  code: workspaceInviteInputSchema,
});

export const workspaceInviteCreateSchema = z.object({
  workspaceId: z.string().uuid(),
  role: assignableUserRoleSchema,
});

export const workspaceInviteRevokeSchema = z.object({
  workspaceId: z.string().uuid(),
  inviteId: z.string().uuid(),
});

export const workspaceMemberLeaveSchema = z.object({
  workspaceId: z.string().uuid(),
});

export const workspaceMemberRemoveSchema = z.object({
  workspaceId: z.string().uuid(),
  memberUserId: z.string().uuid(),
});

export const workspaceMemberRoleUpdateSchema = z.object({
  workspaceId: z.string().uuid(),
  memberUserId: z.string().uuid(),
  role: assignableUserRoleSchema,
});

export const workspaceDeleteSchema = z.object({
  workspaceId: z.string().uuid(),
  confirmation: workspaceSlugSchema,
});

export const departmentIdSchema = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and single hyphens.");

export const workspaceDepartmentCreateSchema = z.object({
  workspaceId: z.string().uuid(),
  id: departmentIdSchema,
  name: z.string().trim().min(2, "Department name is required.").max(80),
  description: z.string().trim().max(200).default(""),
});

export const workspaceDepartmentDeleteSchema = z.object({
  workspaceId: z.string().uuid(),
  id: departmentIdSchema,
});

// Global search term. Everything but letters, digits, spaces, and hyphens becomes a
// space, because the term is interpolated into a PostgREST `or()` filter where
// commas, dots, parentheses, and quotes are syntax and `%`, `_`, `*` are wildcards.
export const globalSearchQuerySchema = z
  .string()
  .max(200)
  .transform((value) => value.replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80))
  .pipe(z.string().min(2, "Type at least 2 characters."));

export type Priority = z.infer<typeof prioritySchema>;
export type Department = z.infer<typeof departmentSchema>;
export type RequestStatus = z.infer<typeof requestStatusSchema>;
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

// `priorities` runs from least to most urgent.
export function priorityRank(priority: Priority) {
  return priorities.indexOf(priority);
}

export const activeTicketStatuses = ["new", "open", "in-progress"] as const;
export const finishedTicketStatuses = ["resolved", "closed"] as const;
// "Urgent" in ticket filters and on the dashboard.
export const urgentPriorities = ["high", "critical"] as const;

// The cutoff for the "over 3 days old" ticket filter. It is not a target: see DUE_HOURS.
export const AGING_TICKET_DAYS = 3;

export function agingTicketCutoff(now = Date.now()) {
  return new Date(now - AGING_TICKET_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export const ticketSorts = ["newest", "oldest", "updated", "priority", "due"] as const;
export type TicketSort = (typeof ticketSorts)[number];

// Every filter on the ticket list. The dashboard's cards link to these, so a count there
// has to follow the same rules as the matching filter here.
export interface TicketListFilter {
  // "resolved" also covers closed, as the list's Resolved tab always has.
  status?: TicketStatus | "active" | "resolved-only";
  priority?: Priority | "urgent";
  department?: string;
  // A member's id, or the members a ticket can be assigned to when looking for
  // unassigned tickets: one held by anyone else counts as unassigned.
  assignee?: { id: string } | { noneOf: string[] };
  aging?: boolean;
  // Past its due date and still active.
  overdue?: boolean;
  term?: string;
  sort: TicketSort;
  page: number;
  requesterUserId?: string;
}

export function isOpenRequest(status: RequestStatus) {
  return (openRequestStatuses as readonly RequestStatus[]).includes(status);
}

export type TriageSource = z.infer<typeof triageSourceSchema>;
export type UserRole = z.infer<typeof userRoleSchema>;
export type AssignableUserRole = z.infer<typeof assignableUserRoleSchema>;
export type NotificationType = (typeof notificationTypes)[number];
export type RequestSubmission = z.infer<typeof requestSubmissionSchema>;
export type TriageDraft = z.infer<typeof triageDraftSchema>;
export type AuthCredentials = z.infer<typeof authCredentialsSchema>;

export interface DepartmentRecord {
  id: Department;
  name: string;
  description: string;
}

export interface RequestRecord extends RequestSubmission {
  id: string;
  workspaceId: string;
  requesterUserId?: string;
  status: RequestStatus;
  imageUrl?: string;
  duplicateOfTicketId?: string;
  // Why a request was rejected. The requester can read it.
  decisionNote?: string;
  createdAt: string;
  reviewedAt?: string;
}

// One message in the conversation between a requester and the team.
export interface RequestMessageRecord {
  id: string;
  authorName: string;
  fromStaff: boolean;
  body: string;
  createdAt: string;
}

// The ticket a request became, or the one it duplicates. A duplicate's ticket usually
// belongs to someone else, so this carries nothing but its id and status.
export interface RequestTicket {
  id: string;
  status: TicketStatus;
  canOpen: boolean;
}

export interface RequestListItem {
  id: string;
  // Missing when the request has no triage result, which also means it has no page.
  title?: string;
  description: string;
  location: string;
  contactName: string;
  status: RequestStatus;
  ticket?: Pick<RequestTicket, "id" | "status">;
  createdAt: string;
}

export type TicketListItem = Pick<
  TicketRecord,
  "id" | "title" | "department" | "assigneeUserId" | "location" | "status" | "priority" | "updatedAt" | "dueAt"
>;

// A request an admin closed as a duplicate of a ticket.
export interface LinkedRequest {
  id: string;
  description: string;
  contactName: string;
}

export interface TriageResultRecord extends TriageDraft {
  id: string;
  workspaceId: string;
  requestId: string;
  createdAt: string;
}

export interface TicketRecord {
  id: string;
  workspaceId: string;
  requestId?: string;
  requesterUserId?: string;
  assigneeUserId?: string;
  title: string;
  description: string;
  location: string;
  contactName: string;
  urgencyNote: string;
  status: TicketStatus;
  priority: Priority;
  department: Department;
  category: string;
  triageSummary: string;
  priorityReasoning: string;
  resolutionNotes: string;
  duplicateOfTicketId?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  closedAt?: string;
  // Missing on tickets finished before due dates existed. Only admins are shown it.
  dueAt?: string;
}

export interface TicketActivityRecord {
  id: string;
  workspaceId: string;
  ticketId?: string;
  requestId?: string;
  action: string;
  actor: string;
  details: string;
  createdAt: string;
}

export interface TicketNoteRecord {
  id: string;
  workspaceId: string;
  ticketId: string;
  actor: string;
  body: string;
  createdAt: string;
}

export interface SimilarTicket {
  id: string;
  title: string;
  status: TicketStatus;
  priority: Priority;
  department: Department;
  reason: string;
}

export type GlobalSearchTicket = Pick<TicketRecord, "id" | "title" | "status" | "priority">;

export interface UserProfileRecord {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
  // Display-name change throttling window (see lib/display-name.ts). Optional so
  // rows written before the migration and the AppUser projection stay valid.
  nameChangeCount?: number;
  nameChangeWindowStart?: string;
  // Set on profiles created for a live-demo visitor. Optional because rows written
  // before the demo migration have no such column value to project.
  isDemo?: boolean;
}

export interface AppUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  // True only for a live-demo visitor with no Clerk account. Required rather than
  // optional so every place that builds an AppUser has to state which it is. A demo
  // principal that silently defaulted to "real" would bypass the whole deny-list.
  isDemo: boolean;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  slug: string;
  createdBy?: string;
  createdAt: string;
  // Live-demo state. Optional because the workspace-shaped rows returned by the
  // create/join RPCs don't carry these columns; absent means "a real workspace",
  // which is the safe reading: the demo chrome stays hidden rather than showing
  // an expiry countdown on somebody's real data.
  isDemo?: boolean;
  expiresAt?: string;
}

export interface WorkspaceMemberRecord {
  id: string;
  workspaceId: string;
  userId: string;
  role: UserRole;
  createdAt: string;
}

export interface WorkspaceMemberSummary extends WorkspaceMemberRecord {
  email: string;
  displayName: string;
}

export interface WorkspaceInviteRecord {
  id: string;
  workspaceId: string;
  code: string;
  role: AssignableUserRole;
  createdBy?: string;
  expiresAt?: string;
  usedAt?: string;
  revokedAt?: string;
  isReusable: boolean;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  workspaceId: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  link?: string;
  actor: string;
  readAt?: string;
  createdAt: string;
}

// Serializable shape passed to client components (bell + notifications page).
export interface NotificationView {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link?: string;
  actor: string;
  read: boolean;
  createdAt: string;
}

export interface RequestAttachmentRecord {
  id: string;
  workspaceId: string;
  requestId: string;
  fileName: string;
  storagePath: string;
  publicUrl?: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}
