import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getRuntimeSetupStatus,
  getSupabaseAdminClient,
  requireSupabaseAdminClient,
} from "@/lib/supabase";
import {
  activeTicketStatuses,
  agingTicketCutoff,
  defaultDepartmentIds,
  finishedTicketStatuses,
  isOpenRequest,
  openRequestStatuses,
  priorityRank,
  workspaceDepartmentCreateSchema,
  workspaceDepartmentDeleteSchema,
  type Department,
  type DepartmentRecord,
  type AppUser,
  type GlobalSearchTicket,
  type LinkedRequest,
  type Priority,
  type RequestAttachmentRecord,
  type RequestListItem,
  type RequestMessageRecord,
  type RequestRecord,
  type RequestStatus,
  type RequestSubmission,
  type RequestTicket,
  type SimilarTicket,
  type TicketActivityRecord,
  type TicketListFilter,
  type TicketListItem,
  type TicketNoteRecord,
  type TicketRecord,
  type TicketStatus,
  type TriageDraft,
  type TriageResultRecord,
  urgentPriorities,
} from "@/lib/schema";
import { assertWorkspaceMutable, DEMO_WORKSPACE_ID, MAX_CUSTOM_WORKSPACE_DEPARTMENTS, requireAssignableWorkspaceMember } from "@/lib/workspaces";
import { nextTicketDueAt, ticketDueAt } from "@/lib/due-dates";
import { mentionsHazard } from "@/lib/triage";
import { PublicError } from "@/lib/errors";
import {
  getUserDisplayName,
  notifyDuplicateStatusChanged,
  notifyRequesterOfMessage,
  notifyRequestSubmitted,
  notifyRequestDecision,
  notifyStaffOfMessage,
  notifyTicketAssigned,
  notifyTicketStatusChanged,
} from "@/lib/notifications";
import { captureOperationalError } from "@/lib/monitoring";

export interface ReviewItem {
  request: RequestRecord;
  triage: TriageResultRecord;
  similarTickets: SimilarTicket[];
  attachments: RequestAttachmentRecord[];
}

// What the review queue lists. Files and similar tickets load when a request is opened.
export type ReviewQueueItem = Pick<ReviewItem, "request" | "triage">;

export interface RequestBundle extends ReviewItem {
  messages: RequestMessageRecord[];
  ticket?: RequestTicket;
}

export interface DashboardData {
  setupRequired?: string[];
  counts: {
    newRequests: number;
    openTickets: number;
    urgent: number;
    unassigned: number;
    assignedToViewer: number;
    overdue: number;
    resolved: number;
  };
  priorityDistribution: { priority: Priority; count: number }[];
  departmentWorkload: { department: Department; count: number }[];
  resolutionTrend: { label: string; resolved: number }[];
  recentActivity: TicketActivityRecord[];
  featuredReview?: ReviewQueueItem;
}

type SupabaseRow = Record<string, unknown>;
type SupabaseError = { message: string } | null;
type SeedRecord<T extends { workspaceId: string }> = Omit<T, "workspaceId">;

const defaultDepartments: DepartmentRecord[] = [
  { id: "it", name: "IT", description: "Network, devices, software, projectors, printers, accounts." },
  { id: "facilities", name: "Facilities", description: "General building operations and space coordination." },
  { id: "maintenance", name: "Maintenance", description: "HVAC, leaks, electrical, plumbing, repairs." },
  { id: "security", name: "Security", description: "Access control, doors, gates, badges, incidents." },
  { id: "admin", name: "Admin", description: "Admin records, scheduling, office supplies, front desk operations." },
  { id: "clinic", name: "Clinic / Health", description: "Patient areas, health concerns, medical rooms, clinical workflow support." },
];

const seededRequests: SeedRecord<RequestRecord>[] = [
  {
    id: "REQ-1001",
    description: "There is a significant water leak coming from the ceiling near the back emergency exit. Water is pooling on the floor.",
    location: "Outpatient Wing, Main Corridor",
    contactName: "Sarah Jenkins",
    urgencyNote: "Morning patient intake starts in 2 hours.",
    status: "needs-review",
    createdAt: "2026-05-24T05:10:00.000Z",
  },
  {
    id: "REQ-1002",
    description: "The pediatric wing waiting area is very warm. Thermostat says 78 degrees and patients are complaining.",
    location: "Clinic Wing C",
    contactName: "Dr. Emily Ross",
    urgencyNote: "Patients are complaining.",
    status: "needs-review",
    createdAt: "2026-05-24T05:20:00.000Z",
  },
  {
    id: "REQ-1003",
    description: "Aircon in Recovery Room 304 is leaking again. Floor is wet near the outlet.",
    location: "Recovery Wing, Room 304",
    contactName: "Nurse Station",
    urgencyNote: "Wet floor near patients and staff.",
    status: "needs-review",
    duplicateOfTicketId: "TRG-1038",
    createdAt: "2026-05-24T05:30:00.000Z",
  },
  {
    id: "REQ-1004",
    description: "Someone reported smoke smell near the server closet and the network rack fans are loud.",
    location: "Admin Block, Server Closet",
    contactName: "Front Desk",
    urgencyNote: "Possible electrical issue.",
    status: "needs-review",
    createdAt: "2026-05-24T05:42:00.000Z",
  },
  {
    id: "REQ-1005",
    description: "The copy room is out of clinic intake forms and letter paper.",
    location: "Building 2, Copy Room 2A",
    contactName: "Admin Assistant",
    urgencyNote: "",
    status: "rejected",
    reviewedAt: "2026-05-24T04:00:00.000Z",
    createdAt: "2026-05-24T03:40:00.000Z",
  },
];

const seededTriageResults: SeedRecord<TriageResultRecord>[] = [
  {
    id: "TRI-1001",
    requestId: "REQ-1001",
    source: "groq",
    title: "Water leak at Outpatient Wing, Main Corridor",
    category: "Maintenance",
    priority: "critical",
    department: "maintenance",
    summary: "Maintenance should dispatch immediately to the outpatient corridor. Water is pooling near an emergency exit before morning patient intake.",
    priorityReasoning: "Pooling water creates slip risk, potential property damage, and direct disruption to patient intake.",
    similarTicketIds: ["TRG-1038"],
    createdAt: "2026-05-24T05:11:00.000Z",
  },
  {
    id: "TRI-1002",
    requestId: "REQ-1002",
    source: "groq",
    title: "HVAC issue at Clinic Wing C",
    category: "Maintenance",
    priority: "high",
    department: "maintenance",
    summary: "Maintenance should inspect Clinic Wing C. The waiting area is too warm for patient comfort.",
    priorityReasoning: "Patient-facing spaces need faster response because comfort and care operations are affected.",
    similarTicketIds: ["TRG-1048"],
    createdAt: "2026-05-24T05:21:00.000Z",
  },
  {
    id: "TRI-1003",
    requestId: "REQ-1003",
    source: "groq",
    title: "HVAC issue at Recovery Wing, Room 304",
    category: "Maintenance",
    priority: "high",
    department: "maintenance",
    summary: "Maintenance should inspect Recovery Room 304 because the AC leak is recurring and creating a wet floor hazard.",
    priorityReasoning: "Recurring leak and wet flooring create a safety risk for patients and staff.",
    similarTicketIds: ["TRG-1038"],
    createdAt: "2026-05-24T05:31:00.000Z",
  },
  {
    id: "TRI-1004",
    requestId: "REQ-1004",
    source: "groq",
    title: "Possible electrical issue at Admin Block, Server Closet",
    category: "IT",
    priority: "critical",
    department: "it",
    summary: "IT should inspect the server closet immediately and coordinate with Maintenance if electrical risk is confirmed.",
    priorityReasoning: "Smoke smell near network equipment can indicate electrical risk and possible service outage.",
    similarTicketIds: ["TRG-1047"],
    createdAt: "2026-05-24T05:43:00.000Z",
  },
];

const seededTickets: SeedRecord<TicketRecord>[] = [
  {
    id: "TRG-1043",
    title: "Telehealth display unavailable",
    description: "The telehealth display in Consultation Room B is showing a hardware error and the image is very dim.",
    location: "Outpatient Wing, Consultation Room B",
    contactName: "Mark Chen",
    urgencyNote: "Remote consultation at 3 PM.",
    status: "open",
    priority: "medium",
    department: "it",
    category: "IT",
    triageSummary: "Routine telehealth display inspection. Assign to IT before the afternoon consultation.",
    priorityReasoning: "Consultation room equipment is impaired but does not block core operations yet.",
    resolutionNotes: "",
    createdAt: "2026-05-23T14:30:00.000Z",
    updatedAt: "2026-05-23T15:00:00.000Z",
  },
  {
    id: "TRG-1044",
    title: "Keycard access denied at East Gate",
    description: "Several employees report their badges are flashing red at the East Gate turnstiles.",
    location: "East Gate Entrance",
    contactName: "Security Desk",
    urgencyNote: "Creating a backup at the entrance.",
    status: "in-progress",
    priority: "high",
    department: "security",
    category: "Security",
    triageSummary: "Multiple access failures at a primary entry point. Likely authentication sync issue.",
    priorityReasoning: "The issue affects multiple users and creates a physical security bottleneck.",
    resolutionNotes: "",
    createdAt: "2026-05-24T04:45:00.000Z",
    updatedAt: "2026-05-24T04:55:00.000Z",
  },
  {
    id: "TRG-1047",
    title: "Network outage in admin wing",
    description: "The admin wing lost Wi-Fi and wired network access for front desk machines.",
    location: "Admin Block",
    contactName: "Office Manager",
    urgencyNote: "Check-in desk cannot print visitor badges.",
    status: "in-progress",
    priority: "critical",
    department: "it",
    category: "IT",
    triageSummary: "IT should restore admin network access and verify switch health.",
    priorityReasoning: "Front desk operations and visitor access are blocked.",
    resolutionNotes: "",
    createdAt: "2026-05-24T02:35:00.000Z",
    updatedAt: "2026-05-24T03:15:00.000Z",
  },
  {
    id: "TRG-1048",
    title: "Warm air in clinic waiting area",
    description: "Clinic waiting area AC is blowing warm air during afternoon intake.",
    location: "Clinic Wing C",
    contactName: "Nurse Station",
    urgencyNote: "Patients waiting with children.",
    status: "open",
    priority: "high",
    department: "maintenance",
    category: "Maintenance",
    triageSummary: "HVAC issue in patient-facing area requires prompt maintenance inspection.",
    priorityReasoning: "Patient comfort and clinical operations are affected.",
    resolutionNotes: "",
    createdAt: "2026-05-23T22:15:00.000Z",
    updatedAt: "2026-05-23T22:25:00.000Z",
  },
  {
    id: "TRG-1030",
    title: "Restock copy paper",
    description: "The copy room on the 2nd floor is completely out of letter-sized paper.",
    location: "Building 2, Copy Room 2A",
    contactName: "Admin Assistant",
    urgencyNote: "",
    status: "resolved",
    priority: "low",
    department: "admin",
    category: "Admin",
    triageSummary: "Standard supply request.",
    priorityReasoning: "Routine request with no immediate operational threat.",
    resolutionNotes: "Restocked 10 reams of letter paper and added a reorder marker.",
    createdAt: "2026-05-22T09:00:00.000Z",
    updatedAt: "2026-05-22T10:15:00.000Z",
    resolvedAt: "2026-05-22T10:15:00.000Z",
  },
  {
    id: "TRG-1038",
    title: "AC drain leak near Recovery Room 304",
    description: "AC drain line leaked near Recovery Room 304 and made the tile slippery.",
    location: "Recovery Wing, Room 304",
    contactName: "Facilities Desk",
    urgencyNote: "",
    status: "closed",
    priority: "high",
    department: "maintenance",
    category: "Maintenance",
    triageSummary: "HVAC drain issue created a slip hazard.",
    priorityReasoning: "Wet flooring can create safety risk.",
    resolutionNotes: "Drain line cleared and floor dried. Monitor for recurrence.",
    createdAt: "2026-05-20T02:00:00.000Z",
    updatedAt: "2026-05-20T06:00:00.000Z",
    resolvedAt: "2026-05-20T05:30:00.000Z",
    closedAt: "2026-05-20T06:00:00.000Z",
  },
];

const seededActivity: SeedRecord<TicketActivityRecord>[] = [
  { id: "ACT-1001", ticketId: "TRG-1047", action: "Ticket approved", actor: "Admin", details: "Approved as critical IT incident.", createdAt: "2026-05-24T02:40:00.000Z" },
  { id: "ACT-1002", ticketId: "TRG-1047", action: "Status changed", actor: "IT Lead", details: "Moved to in progress; checking switch uplink.", createdAt: "2026-05-24T03:15:00.000Z" },
  { id: "ACT-1003", ticketId: "TRG-1044", action: "Ticket approved", actor: "System", details: "Assigned to Security.", createdAt: "2026-05-24T04:50:00.000Z" },
  { id: "ACT-1004", ticketId: "TRG-1044", action: "Status changed", actor: "Security Desk", details: "Badge sync check started.", createdAt: "2026-05-24T04:55:00.000Z" },
  { id: "ACT-1005", requestId: "REQ-1001", action: "AI triage completed", actor: "System", details: "Critical maintenance request with patient intake impact.", createdAt: "2026-05-24T05:11:00.000Z" },
  { id: "ACT-1006", requestId: "REQ-1002", action: "AI triage completed", actor: "System", details: "High-priority clinic HVAC request.", createdAt: "2026-05-24T05:21:00.000Z" },
  { id: "ACT-1007", requestId: "REQ-1003", action: "AI triage completed", actor: "System", details: "Similar Room 304 AC drain leak found.", createdAt: "2026-05-24T05:31:00.000Z" },
  { id: "ACT-1008", requestId: "REQ-1004", action: "AI triage completed", actor: "System", details: "Critical IT request with electrical risk language.", createdAt: "2026-05-24T05:43:00.000Z" },
  { id: "ACT-1009", ticketId: "TRG-1030", action: "Resolved", actor: "Admin", details: "Supplies restocked.", createdAt: "2026-05-22T10:15:00.000Z" },
  { id: "ACT-1010", ticketId: "TRG-1038", action: "Closed", actor: "Maintenance", details: "Drain line cleared and monitored.", createdAt: "2026-05-20T06:00:00.000Z" },
  { id: "ACT-1011", ticketId: "TRG-1048", action: "Assigned", actor: "Maintenance Lead", details: "HVAC technician assigned for clinic waiting area inspection.", createdAt: "2026-05-24T05:50:00.000Z" },
  { id: "ACT-1012", ticketId: "TRG-1043", action: "Note added", actor: "IT Support", details: "Replacement telehealth display cable pulled from storage.", createdAt: "2026-05-24T06:05:00.000Z" },
  { id: "ACT-1013", ticketId: "TRG-1044", action: "Vendor contacted", actor: "Security Desk", details: "Access controller vendor asked to review East Gate sync logs.", createdAt: "2026-05-24T06:18:00.000Z" },
  { id: "ACT-1014", ticketId: "TRG-1047", action: "Escalated", actor: "IT Lead", details: "Network outage escalated to infrastructure team.", createdAt: "2026-05-24T06:32:00.000Z" },
  { id: "ACT-1015", requestId: "REQ-1002", action: "Review pending", actor: "Admin", details: "Clinic HVAC request kept in review for technician availability.", createdAt: "2026-05-24T06:45:00.000Z" },
  { id: "ACT-1016", ticketId: "TRG-1048", action: "Status changed", actor: "Maintenance Lead", details: "Clinic waiting area ticket moved to in progress.", createdAt: "2026-05-24T07:00:00.000Z" },
  { id: "ACT-1017", ticketId: "TRG-1043", action: "Scheduled", actor: "IT Support", details: "Telehealth display inspection scheduled before remote consultation.", createdAt: "2026-05-24T07:15:00.000Z" },
  { id: "ACT-1018", requestId: "REQ-1004", action: "Safety check requested", actor: "Admin", details: "Maintenance asked to inspect outlet and smoke smell near server closet.", createdAt: "2026-05-24T07:28:00.000Z" },
  { id: "ACT-1019", ticketId: "TRG-1044", action: "Controller restarted", actor: "Security Desk", details: "East Gate controller restart completed; monitoring badge scans.", createdAt: "2026-05-24T07:42:00.000Z" },
  { id: "ACT-1020", ticketId: "TRG-1047", action: "Service restored", actor: "IT Lead", details: "Admin wing wired network restored after uplink replacement.", createdAt: "2026-05-24T07:55:00.000Z" },
];

const seededNotes: SeedRecord<TicketNoteRecord>[] = [
  {
    id: "NOTE-1001",
    ticketId: "TRG-1047",
    actor: "IT Lead",
    body: "Switch uplink is flapping; replacing patch cable before escalating to ISP.",
    createdAt: "2026-05-24T03:20:00.000Z",
  },
  {
    id: "NOTE-1002",
    ticketId: "TRG-1044",
    actor: "Security Desk",
    body: "Badge failures are isolated to the east gate controller.",
    createdAt: "2026-05-24T05:05:00.000Z",
  },
];

// Shown when a review decision arrives for a request that is no longer waiting on one.
const REQUEST_ALREADY_REVIEWED_MESSAGE = "That request was already reviewed. Refresh the queue to see where it stands.";

// Shown when a reply raised the priority after the review page was opened.
const REQUEST_TRIAGE_CHANGED_MESSAGE = "New safety information changed this request's priority. Copy anything you typed, then reload the page before deciding.";

// Shown when a ticket was saved by someone else after this form was opened.
const TICKET_CHANGED_MESSAGE = "This ticket changed since you opened it. Copy anything you typed, then reload the page to see the latest version.";

// Shown when the ticket fields were saved but the separate note insert failed.
const TICKET_NOTE_FAILED_MESSAGE = "The ticket was saved, but your internal note was not. Copy the note, reload the page, and add it again.";

// What the activity feed records in place of an internal note's text.
export const INTERNAL_NOTE_ACTIVITY_TEXT = "Internal note added.";

function now() {
  return new Date().toISOString();
}

function withDemoWorkspace<T extends object>(record: T) {
  return { ...record, workspaceId: DEMO_WORKSPACE_ID };
}

function requireNoError(error: SupabaseError, context: string) {
  if (error) {
    throw new Error(`${context}: ${error.message}`);
  }
}

// Postgres unique-violation (23505) surfaces as a "duplicate key" message.
function isDuplicateKeyError(message: string) {
  return message.includes("duplicate key") || message.includes("_pkey");
}

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function asDepartment(value: unknown): Department {
  return asString(value) as Department;
}

function asPriority(value: unknown): Priority {
  return asString(value) as Priority;
}

function asTicketStatus(value: unknown): TicketStatus {
  return asString(value) as TicketStatus;
}

function asStringArray(value: unknown) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
    } catch {
      return value ? [value] : [];
    }
  }

  return [];
}

function requestToRow(request: RequestRecord) {
  return {
    id: request.id,
    workspace_id: request.workspaceId,
    requester_user_id: request.requesterUserId ?? null,
    description: request.description,
    location: request.location,
    contact_name: request.contactName,
    urgency_note: request.urgencyNote,
    image_url: request.imageUrl ?? null,
    status: request.status,
    duplicate_of_ticket_id: request.duplicateOfTicketId ?? null,
    created_at: request.createdAt,
    reviewed_at: request.reviewedAt ?? null,
  };
}

function requestFromRow(row: SupabaseRow): RequestRecord {
  return {
    id: asString(row.id),
    workspaceId: asString(row.workspace_id),
    requesterUserId: row.requester_user_id ? asString(row.requester_user_id) : undefined,
    description: asString(row.description),
    location: asString(row.location),
    contactName: asString(row.contact_name),
    urgencyNote: asString(row.urgency_note),
    status: asString(row.status) as RequestRecord["status"],
    imageUrl: row.image_url ? asString(row.image_url) : undefined,
    duplicateOfTicketId: row.duplicate_of_ticket_id ? asString(row.duplicate_of_ticket_id) : undefined,
    decisionNote: row.decision_note ? asString(row.decision_note) : undefined,
    createdAt: asString(row.created_at),
    reviewedAt: row.reviewed_at ? asString(row.reviewed_at) : undefined,
  };
}

function triageToRow(triage: TriageResultRecord) {
  return {
    id: triage.id,
    workspace_id: triage.workspaceId,
    request_id: triage.requestId,
    source: triage.source,
    title: triage.title,
    category: triage.category,
    priority: triage.priority,
    department: triage.department,
    summary: triage.summary,
    priority_reasoning: triage.priorityReasoning,
    similar_ticket_ids: triage.similarTicketIds,
    created_at: triage.createdAt,
  };
}

function triageFromRow(row: SupabaseRow): TriageResultRecord {
  return {
    id: asString(row.id),
    workspaceId: asString(row.workspace_id),
    requestId: asString(row.request_id),
    source: asString(row.source) as TriageResultRecord["source"],
    title: asString(row.title),
    category: asString(row.category),
    priority: asPriority(row.priority),
    department: asDepartment(row.department),
    summary: asString(row.summary),
    priorityReasoning: asString(row.priority_reasoning),
    similarTicketIds: asStringArray(row.similar_ticket_ids),
    createdAt: asString(row.created_at),
  };
}

function ticketToRow(ticket: TicketRecord) {
  return {
    id: ticket.id,
    workspace_id: ticket.workspaceId,
    request_id: ticket.requestId ?? null,
    requester_user_id: ticket.requesterUserId ?? null,
    // Only sent when set, so creating an unassigned ticket still works on a database
    // that has not added the assignee column yet.
    ...(ticket.assigneeUserId ? { assignee_user_id: ticket.assigneeUserId } : {}),
    title: ticket.title,
    description: ticket.description,
    location: ticket.location,
    contact_name: ticket.contactName,
    urgency_note: ticket.urgencyNote,
    status: ticket.status,
    priority: ticket.priority,
    department: ticket.department,
    category: ticket.category,
    triage_summary: ticket.triageSummary,
    priority_reasoning: ticket.priorityReasoning,
    resolution_notes: ticket.resolutionNotes,
    duplicate_of_ticket_id: ticket.duplicateOfTicketId ?? null,
    created_at: ticket.createdAt,
    updated_at: ticket.updatedAt,
    resolved_at: ticket.resolvedAt ?? null,
    closed_at: ticket.closedAt ?? null,
    ...(ticket.dueAt ? { due_at: ticket.dueAt } : {}),
  };
}

function ticketFromRow(row: SupabaseRow): TicketRecord {
  return {
    id: asString(row.id),
    workspaceId: asString(row.workspace_id),
    requestId: row.request_id ? asString(row.request_id) : undefined,
    requesterUserId: row.requester_user_id ? asString(row.requester_user_id) : undefined,
    assigneeUserId: row.assignee_user_id ? asString(row.assignee_user_id) : undefined,
    title: asString(row.title),
    description: asString(row.description),
    location: asString(row.location),
    contactName: asString(row.contact_name),
    urgencyNote: asString(row.urgency_note),
    status: asTicketStatus(row.status),
    priority: asPriority(row.priority),
    department: asDepartment(row.department),
    category: asString(row.category),
    triageSummary: asString(row.triage_summary),
    priorityReasoning: asString(row.priority_reasoning),
    resolutionNotes: asString(row.resolution_notes),
    duplicateOfTicketId: row.duplicate_of_ticket_id ? asString(row.duplicate_of_ticket_id) : undefined,
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    resolvedAt: row.resolved_at ? asString(row.resolved_at) : undefined,
    closedAt: row.closed_at ? asString(row.closed_at) : undefined,
    dueAt: row.due_at ? asString(row.due_at) : undefined,
  };
}

function activityToRow(activity: TicketActivityRecord) {
  return {
    id: activity.id,
    workspace_id: activity.workspaceId,
    ticket_id: activity.ticketId ?? null,
    request_id: activity.requestId ?? null,
    action: activity.action,
    actor: activity.actor,
    details: activity.details,
    created_at: activity.createdAt,
  };
}

function productActivityText(value: string) {
  return value
    .replace(/\bGroq triage completed\b/g, "AI triage completed")
    .replace(/\bRequest submitted\b/g, "Request saved")
    .replace(/\bGroq\b/g, "AI")
    .replace(/\bSupabase\b/g, "workspace");
}

function activityFromRow(row: SupabaseRow): TicketActivityRecord {
  return {
    id: asString(row.id),
    workspaceId: asString(row.workspace_id),
    ticketId: row.ticket_id ? asString(row.ticket_id) : undefined,
    requestId: row.request_id ? asString(row.request_id) : undefined,
    action: productActivityText(asString(row.action)),
    actor: asString(row.actor),
    details: productActivityText(asString(row.details)),
    createdAt: asString(row.created_at),
  };
}

function noteToRow(note: TicketNoteRecord) {
  return {
    id: note.id,
    workspace_id: note.workspaceId,
    ticket_id: note.ticketId,
    actor: note.actor,
    body: note.body,
    created_at: note.createdAt,
  };
}

function noteFromRow(row: SupabaseRow): TicketNoteRecord {
  return {
    id: asString(row.id),
    workspaceId: asString(row.workspace_id),
    ticketId: asString(row.ticket_id),
    actor: asString(row.actor),
    body: asString(row.body),
    createdAt: asString(row.created_at),
  };
}

function attachmentFromRow(row: SupabaseRow): RequestAttachmentRecord {
  return {
    id: asString(row.id),
    workspaceId: asString(row.workspace_id),
    requestId: asString(row.request_id),
    fileName: asString(row.file_name) || asString(row.storage_path).split("/").pop() || "Attachment",
    storagePath: asString(row.storage_path),
    publicUrl: row.public_url ? asString(row.public_url) : undefined,
    contentType: asString(row.content_type),
    sizeBytes: Number(row.size_bytes ?? 0),
    createdAt: asString(row.created_at),
  };
}

function emptyDashboardData(): DashboardData {
  const status = getRuntimeSetupStatus();

  return {
    setupRequired: status.missing,
    counts: {
      newRequests: 0,
      openTickets: 0,
      urgent: 0,
      unassigned: 0,
      assignedToViewer: 0,
      overdue: 0,
      resolved: 0,
    },
    priorityDistribution: (["critical", "high", "medium", "low"] as Priority[]).map((priority) => ({ priority, count: 0 })),
    departmentWorkload: countByDepartment([]),
    resolutionTrend: buildResolutionTrend([], resolutionTrendDays()),
    recentActivity: [],
  };
}

async function clearWorkspaceTable(client: SupabaseClient, table: string, workspaceId: string) {
  const { error } = await client.from(table).delete().eq("workspace_id", workspaceId);
  requireNoError(error, `Clear ${table}`);
}

async function insertRows(client: SupabaseClient, table: string, rows: SupabaseRow[]) {
  if (rows.length === 0) return;
  const { error } = await client.from(table).insert(rows);
  requireNoError(error, `Insert ${table}`);
}

// Mirrors the prefix whitelist inside the next_entity_id RPC, so an unknown prefix
// is a type error here rather than a runtime exception from Postgres.
type EntityIdPrefix = "REQ" | "TRG" | "TRI" | "ACT" | "NOTE";

// Is this workspace a live-demo workspace? Resolved here rather than threaded through
// every store function so no call site can forget to pass it.
//
// is_demo is written once, when the workspace is created, and nothing ever changes
// it, so the answer is remembered for the life of the server instance. React's
// cache() cannot do this job: it only memoizes during a render, and ids are allocated
// from server actions, which run outside one. There every id paid for this lookup
// again, four times for a single submitted request.
const demoWorkspaceFlags = new Map<string, boolean>();
const DEMO_WORKSPACE_FLAG_LIMIT = 500;

export async function isDemoWorkspace(client: SupabaseClient, workspaceId: string) {
  const known = demoWorkspaceFlags.get(workspaceId);
  if (known !== undefined) return known;

  const { data, error } = await client.from("workspaces").select("is_demo").eq("id", workspaceId).maybeSingle();
  requireNoError(error, "Check demo workspace");

  const row = data as SupabaseRow | null;
  const isDemo = row?.is_demo === true;
  // A missing row is not remembered, so an id asked for before its workspace exists
  // cannot pin the wrong answer.
  if (row) {
    if (demoWorkspaceFlags.size >= DEMO_WORKSPACE_FLAG_LIMIT) demoWorkspaceFlags.clear();
    demoWorkspaceFlags.set(workspaceId, isDemo);
  }
  return isDemo;
}

// Human-readable ids come from Postgres sequences via next_entity_id, which is
// atomic and O(1). This previously selected every row in the table to find the
// highest id, which meant a full-table scan on every insert and a read-modify-write
// race that could hand the same id to two concurrent writers.
//
// Demo workspaces draw from a parallel set of sequences starting at 900000, so demo
// traffic never consumes ticket numbers a real workspace would otherwise use. The
// DEMO_ selector picks the sequence; the id it returns still reads TRG-900123, so the
// format users see is unchanged.
export async function nextEntityId(client: SupabaseClient, prefix: EntityIdPrefix, workspaceId: string) {
  const targetPrefix = (await isDemoWorkspace(client, workspaceId)) ? `DEMO_${prefix}` : prefix;
  const { data, error } = await client.rpc("next_entity_id", { target_prefix: targetPrefix });
  requireNoError(error, `Generate ${prefix} id`);

  const id = asString(data);
  if (!id) throw new Error(`Generate ${prefix} id failed: the database returned no id.`);
  return id;
}

async function addActivity(
  client: SupabaseClient,
  input: Omit<TicketActivityRecord, "id" | "createdAt"> & { createdAt?: string }
) {
  const activity: TicketActivityRecord = {
    id: await nextEntityId(client, "ACT", input.workspaceId),
    createdAt: input.createdAt ?? now(),
    ...input,
  };

  const { error } = await client.from("ticket_activity").insert(activityToRow(activity));
  requireNoError(error, "Insert ticket activity");
  return activity;
}

const ROW_BATCH_SIZE = 1000;

// Reads every matching row, past the API's row limit (usually 1,000). Each batch starts
// after the last id, so rows changing mid-read are neither skipped nor counted twice,
// and it stops at the total, so a lower limit than the batch size is fine too.
// `readBatch` must select the id, order by it ascending, and return an exact count.
async function readAllRows(
  readBatch: (afterId: string) => PromiseLike<{ data: unknown; error: SupabaseError; count: number | null }>,
  context: string,
) {
  const rows: SupabaseRow[] = [];
  for (;;) {
    const { data, error, count } = await readBatch(rows.length > 0 ? asString(rows[rows.length - 1].id) : "");
    requireNoError(error, context);
    const batch = (data ?? []) as SupabaseRow[];
    rows.push(...batch);
    // The count covers only what is left after the last id, including this batch.
    if (batch.length === 0 || batch.length >= (count ?? batch.length)) return rows;
  }
}

async function getLatestTriage(client: SupabaseClient, requestId: string, workspaceId = DEMO_WORKSPACE_ID) {
  const { data, error } = await client
    .from("ai_triage_results")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("request_id", requestId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  requireNoError(error, "Get triage result");
  return data ? triageFromRow(data as SupabaseRow) : undefined;
}

// Refuses a decision made from a review page that is missing a newer triage result.
async function requireCurrentTriage(client: SupabaseClient, requestId: string, workspaceId: string, triageId: string) {
  const triage = await getLatestTriage(client, requestId, workspaceId);
  if (triage && triage.id !== triageId) throw new PublicError(REQUEST_TRIAGE_CHANGED_MESSAGE);
}

async function requireWorkspaceRequest(client: SupabaseClient, requestId: string, workspaceId: string) {
  const { data, error } = await client
    .from("requests")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("id", requestId)
    .maybeSingle();
  requireNoError(error, "Get workspace request");
  if (!data) throw new Error("Request not found.");
}

async function requireWorkspaceTicket(client: SupabaseClient, ticketId: string, workspaceId: string) {
  const { data, error } = await client
    .from("tickets")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("id", ticketId)
    .maybeSingle();
  requireNoError(error, "Get workspace ticket");
  if (!data) throw new PublicError("That ticket was not found in this workspace.");
}

async function listRequestAttachmentsFromClient(client: SupabaseClient, requestId: string, workspaceId: string) {
  const { data, error } = await client
    .from("request_attachments")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("request_id", requestId)
    .order("created_at", { ascending: true });
  requireNoError(error, "List request attachments");
  return ((data ?? []) as SupabaseRow[]).map(attachmentFromRow);
}

// Everything a review screen shows for one request. The three reads do not depend on
// each other, so they run together. Pass `requesterUserId` to match a requester against
// their own tickets only.
async function loadReviewItem(
  client: SupabaseClient,
  request: RequestRecord,
  workspaceId: string,
  requesterUserId?: string,
): Promise<ReviewItem | undefined> {
  const [triage, attachments, candidates] = await Promise.all([
    getLatestTriage(client, request.id, workspaceId),
    listRequestAttachmentsFromClient(client, request.id, workspaceId),
    fetchSimilarityCandidates(client, workspaceId, requesterUserId),
  ]);
  if (!triage) return undefined;

  return {
    request,
    triage,
    similarTickets: rankSimilarTickets(candidates, `${request.description} ${request.location}`, request.id, triage.department),
    attachments,
  };
}

async function getLatestNeedsReview(
  client: SupabaseClient,
  workspaceId: string,
): Promise<ReviewQueueItem | undefined> {
  const { data, error } = await client
    .from("requests")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("status", "needs-review")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  requireNoError(error, "Get latest review item");

  if (!data) return undefined;

  const request = requestFromRow(data as SupabaseRow);
  const triage = await getLatestTriage(client, request.id, workspaceId);
  return triage ? { request, triage } : undefined;
}

export async function resetWorkspaceData(workspaceId = DEMO_WORKSPACE_ID) {
  const client = requireSupabaseAdminClient();

  if (workspaceId !== DEMO_WORKSPACE_ID) {
    throw new Error("Only the seeded demo workspace can be reset.");
  }

  await clearWorkspaceTable(client, "ticket_notes", workspaceId);
  await clearWorkspaceTable(client, "ticket_activity", workspaceId);
  await clearWorkspaceTable(client, "tickets", workspaceId);
  await clearWorkspaceTable(client, "ai_triage_results", workspaceId);
  await clearWorkspaceTable(client, "request_attachments", workspaceId);
  await clearWorkspaceTable(client, "requests", workspaceId);
  await clearWorkspaceTable(client, "workspace_metadata", workspaceId);
  await clearWorkspaceTable(client, "departments", workspaceId);

  await insertRows(client, "departments", defaultDepartments.map((department) => ({
    workspace_id: workspaceId,
    id: department.id,
    name: department.name,
    description: department.description,
  })));
  await insertRows(client, "requests", seededRequests.map(withDemoWorkspace).map(requestToRow));
  await insertRows(client, "ai_triage_results", seededTriageResults.map(withDemoWorkspace).map(triageToRow));
  await insertRows(client, "tickets", seededTickets.map(withDemoWorkspace).map(ticketToRow));
  await insertRows(client, "ticket_activity", seededActivity.map(withDemoWorkspace).map(activityToRow));
  await insertRows(client, "ticket_notes", seededNotes.map(withDemoWorkspace).map(noteToRow));
  await insertRows(client, "workspace_metadata", [
    { workspace_id: workspaceId, key: "seeded", value: "triagedesk-demo-clinic-seed-v4" },
    { workspace_id: workspaceId, key: "seeded_at", value: now() },
  ]);

  return { ok: true };
}

export async function listDepartments(workspaceId = DEMO_WORKSPACE_ID) {
  const client = getSupabaseAdminClient();
  if (!client) return defaultDepartments;

  let { data, error } = await client
    .from("departments")
    .select("id, name, description")
    .eq("workspace_id", workspaceId)
    .order("name");

  if (error?.message.includes("departments.workspace_id")) {
    const fallback = await client.from("departments").select("id, name, description").order("name");
    data = fallback.data;
    error = fallback.error;
  }

  requireNoError(error, "List departments");

  const departments = ((data ?? []) as SupabaseRow[]).map((row) => ({
    id: asDepartment(row.id),
    name: asString(row.name),
    description: asString(row.description),
  }));

  return departments.length > 0 ? departments : defaultDepartments;
}

// Counts custom (non-default) departments in a workspace. Drives the
// MAX_CUSTOM_WORKSPACE_DEPARTMENTS cap and the settings usage indicator; the
// always-present default departments are excluded so they never eat the budget.
export async function countCustomWorkspaceDepartments(workspaceId: string) {
  const client = requireSupabaseAdminClient();
  const { count, error } = await client
    .from("departments")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .not("id", "in", `(${(defaultDepartmentIds as readonly string[]).join(",")})`);
  requireNoError(error, "Count custom departments");
  return count ?? 0;
}

export async function createWorkspaceDepartment(input: unknown, actorRole: "admin" | "owner" | "requester") {
  const parsed = workspaceDepartmentCreateSchema.parse(input);
  assertWorkspaceMutable(parsed.workspaceId);
  if (actorRole !== "admin" && actorRole !== "owner") {
    throw new Error("Workspace admin access is required.");
  }

  // A brand-new custom ID that isn't itself a default consumes a slot; adding a
  // default-ID department (e.g. re-adding "it") doesn't count against the cap.
  const isDefault = (defaultDepartmentIds as readonly string[]).includes(parsed.id);
  if (!isDefault && (await countCustomWorkspaceDepartments(parsed.workspaceId)) >= MAX_CUSTOM_WORKSPACE_DEPARTMENTS) {
    throw new PublicError(`You can create up to ${MAX_CUSTOM_WORKSPACE_DEPARTMENTS} custom departments. Delete one to add another.`);
  }

  const client = requireSupabaseAdminClient();
  const { error } = await client.from("departments").insert({
    workspace_id: parsed.workspaceId,
    id: parsed.id,
    name: parsed.name,
    description: parsed.description,
  });
  if (error && isDuplicateKeyError(error.message)) {
    throw new PublicError(`A department with the ID "${parsed.id}" already exists.`);
  }
  requireNoError(error, "Create department");
}

export async function deleteWorkspaceDepartment(input: unknown, actorRole: "admin" | "owner" | "requester") {
  const parsed = workspaceDepartmentDeleteSchema.parse(input);
  assertWorkspaceMutable(parsed.workspaceId);
  if (actorRole !== "admin" && actorRole !== "owner") {
    throw new Error("Workspace admin access is required.");
  }
  if ((defaultDepartmentIds as readonly string[]).includes(parsed.id)) {
    throw new Error("Default departments cannot be removed.");
  }

  const client = requireSupabaseAdminClient();
  const { data, error } = await client
    .from("departments")
    .delete()
    .eq("workspace_id", parsed.workspaceId)
    .eq("id", parsed.id)
    .select("id")
    .maybeSingle();
  // 23503: the foreign keys from tickets and triage results. The database decides, so a
  // ticket created at the same moment cannot lose its department.
  if ((error as { code?: string } | null)?.code === "23503") {
    throw new PublicError("This department can't be deleted because existing tickets or triage results use it.");
  }
  requireNoError(error, "Delete department");
  if (!data) throw new Error("Department not found.");
}

export async function createRequest(input: RequestSubmission, requester: AppUser, workspaceId = DEMO_WORKSPACE_ID) {
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();
  const timestamp = now();
  const request: RequestRecord = {
    id: await nextEntityId(client, "REQ", workspaceId),
    workspaceId,
    requesterUserId: requester.id,
    ...input,
    contactName: input.contactName || requester.displayName,
    status: "needs-review",
    createdAt: timestamp,
  };

  const { error } = await client.from("requests").insert(requestToRow(request));
  requireNoError(error, "Create request");

  try {
    await addActivity(client, {
      workspaceId,
      requestId: request.id,
      action: "Request saved",
      actor: requester.displayName,
      details: `${request.location}: ${request.description}`,
      createdAt: timestamp,
    });
  } catch (activityError) {
    await discardRequest(request.id, workspaceId);
    throw activityError;
  }

  return request;
}

// Tells admins a request is ready to review. Called only once its files and triage
// are saved, because the review page cannot open a request without a triage result.
export async function announceRequest(request: RequestRecord, requester: AppUser) {
  await notifyRequestSubmitted(requireSupabaseAdminClient(), {
    workspaceId: request.workspaceId,
    requestId: request.id,
    requesterName: requester.displayName || requester.email,
    requesterUserId: requester.id,
  });
}

// Undoes a submission that failed partway. Deleting the request cascades to its
// triage, activity, and attachment rows. Returns whether the row was removed, so the
// caller keeps the uploaded files when their rows may still exist. Best-effort: the
// error that caused the rollback is the one the requester needs to see.
export async function discardRequest(requestId: string, workspaceId: string) {
  try {
    const { data, error } = await requireSupabaseAdminClient()
      .from("requests")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("id", requestId)
      // Never removes a request an admin has already decided.
      .eq("status", "needs-review")
      .select("id")
      .maybeSingle();
    requireNoError(error, "Discard request");
    return Boolean(data);
  } catch (error) {
    captureOperationalError(error, { area: "discard_request" });
    return false;
  }
}

export async function createRequestAttachment(
  requestId: string,
  input: Pick<RequestAttachmentRecord, "fileName" | "storagePath" | "publicUrl" | "contentType" | "sizeBytes">,
  workspaceId = DEMO_WORKSPACE_ID
) {
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();
  await requireWorkspaceRequest(client, requestId, workspaceId);
  const attachment: RequestAttachmentRecord = {
    id: crypto.randomUUID(),
    workspaceId,
    requestId,
    ...input,
    createdAt: now(),
  };
  const { error } = await client.from("request_attachments").insert({
    id: attachment.id,
    workspace_id: attachment.workspaceId,
    request_id: attachment.requestId,
    file_name: attachment.fileName,
    storage_path: attachment.storagePath,
    public_url: attachment.publicUrl ?? null,
    content_type: attachment.contentType,
    size_bytes: attachment.sizeBytes,
    created_at: attachment.createdAt,
  });
  requireNoError(error, "Save request attachment");
  return attachment;
}

export async function saveTriageResult(requestId: string, triage: TriageDraft, workspaceId = DEMO_WORKSPACE_ID) {
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();
  const [, id] = await Promise.all([
    requireWorkspaceRequest(client, requestId, workspaceId),
    nextEntityId(client, "TRI", workspaceId),
  ]);
  const record: TriageResultRecord = {
    id,
    workspaceId,
    requestId,
    ...triage,
    createdAt: now(),
  };

  const { error } = await client.from("ai_triage_results").insert(triageToRow(record));
  requireNoError(error, "Save triage result");

  await addActivity(client, {
    workspaceId,
    requestId,
    action: record.source === "groq" ? "AI triage completed" : "Keyword triage completed",
    actor: "System",
    details: `${record.priority.toUpperCase()} ${record.category} request assigned to ${record.department}.`,
    createdAt: record.createdAt,
  });

  return record;
}

// Most urgent first, then whoever has waited longest.
export async function listReviewItems(workspaceId = DEMO_WORKSPACE_ID): Promise<ReviewQueueItem[]> {
  const client = getSupabaseAdminClient();
  if (!client) return [];

  const { data, error } = await client
    .from("requests")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("status", "needs-review")
    .order("created_at", { ascending: true });
  requireNoError(error, "List review items");

  const requests = ((data ?? []) as SupabaseRow[]).map(requestFromRow);
  if (requests.length === 0) return [];

  // One read for the whole queue, newest triage first, so the first one seen for a
  // request is its latest.
  const triageRows = await selectByRequestIds(client, requests.map((request) => request.id), workspaceId);
  const triageByRequest = new Map<string, TriageResultRecord>();
  for (const row of triageRows) {
    const triage = triageFromRow(row);
    if (!triageByRequest.has(triage.requestId)) triageByRequest.set(triage.requestId, triage);
  }

  return requests
    .flatMap((request): ReviewQueueItem[] => {
      const triage = triageByRequest.get(request.id);
      return triage ? [{ request, triage }] : [];
    })
    // The sort is stable, so equal priorities keep the oldest-first order of the read.
    .sort((a, b) => priorityRank(b.triage.priority) - priorityRank(a.triage.priority));
}

export async function getRequestBundle(requestId: string, requesterUserId?: string, workspaceId = DEMO_WORKSPACE_ID): Promise<RequestBundle | undefined> {
  const client = getSupabaseAdminClient();
  if (!client) return undefined;

  let query = client.from("requests").select("*").eq("workspace_id", workspaceId).eq("id", requestId);
  if (requesterUserId) {
    query = query.eq("requester_user_id", requesterUserId);
  }
  const { data, error } = await query.maybeSingle();
  requireNoError(error, "Get request");

  if (!data) return undefined;

  const request = requestFromRow(data as SupabaseRow);
  const [item, messages, ticket] = await Promise.all([
    loadReviewItem(client, request, workspaceId, requesterUserId),
    listRequestMessages(client, request.id, workspaceId),
    getRequestTicket(client, request, workspaceId, requesterUserId),
  ]);
  return item ? { ...item, messages, ticket } : undefined;
}

// Newest messages win if a thread is ever longer than this.
const REQUEST_MESSAGE_LIMIT = 200;

// Callers must already have checked that the viewer may see the request.
async function listRequestMessages(client: SupabaseClient, requestId: string, workspaceId: string): Promise<RequestMessageRecord[]> {
  const { data, error } = await client
    .from("request_messages")
    .select("id, author_name, from_staff, body, created_at")
    .eq("workspace_id", workspaceId)
    .eq("request_id", requestId)
    .order("created_at", { ascending: false })
    .limit(REQUEST_MESSAGE_LIMIT);
  requireNoError(error, "List request messages");
  return ((data ?? []) as SupabaseRow[])
    .map((row) => ({
      id: asString(row.id),
      authorName: asString(row.author_name),
      fromStaff: row.from_staff === true,
      body: asString(row.body),
      createdAt: asString(row.created_at),
    }))
    .reverse();
}

async function getRequestTicket(
  client: SupabaseClient,
  request: RequestRecord,
  workspaceId: string,
  requesterUserId?: string,
): Promise<RequestTicket | undefined> {
  const duplicateOf = request.status === "duplicate" ? request.duplicateOfTicketId : undefined;
  if (request.status !== "approved" && !duplicateOf) return undefined;

  // Only these columns: a duplicate's ticket usually belongs to another requester.
  const query = client.from("tickets").select("id, status, requester_user_id").eq("workspace_id", workspaceId);
  const { data, error } = await (duplicateOf ? query.eq("id", duplicateOf) : query.eq("request_id", request.id)).maybeSingle();
  requireNoError(error, "Get request ticket");
  if (!data) return undefined;

  const row = data as SupabaseRow;
  return {
    id: asString(row.id),
    status: asTicketStatus(row.status),
    canOpen: !requesterUserId || row.requester_user_id === requesterUserId,
  };
}

// PostgREST refuses a page past the end, which an old link can ask for. Show the first
// page instead.
async function readPageOrFirst<T extends { error: { code?: string } | null }>(readPage: (page: number) => PromiseLike<T>, page: number) {
  const result = await readPage(page);
  if (result.error?.code !== "PGRST103" || page === 1) return { page, result };
  return { page: 1, result: await readPage(1) };
}

export const REQUESTS_PER_PAGE = 10;

// One page of requests, filtered and counted by the database. Pass `requesterUserId`
// for requesters so they only list their own. `term` must already be sanitized by
// globalSearchQuerySchema: it is interpolated into a PostgREST `or()` filter.
export async function listRequests(
  input: { status?: RequestStatus; term?: string; page: number; requesterUserId?: string },
  workspaceId: string,
): Promise<{ items: RequestListItem[]; total: number; page: number }> {
  const client = getSupabaseAdminClient();
  if (!client) return { items: [], total: 0, page: 1 };

  const readPage = (page: number) => {
    let query = client
      .from("requests")
      .select("id, description, location, contact_name, status, duplicate_of_ticket_id, created_at", { count: "exact" })
      .eq("workspace_id", workspaceId);
    if (input.requesterUserId) query = query.eq("requester_user_id", input.requesterUserId);
    if (input.status) query = query.eq("status", input.status);
    if (input.term) {
      const pattern = `"%${input.term}%"`;
      query = query.or(["id", "description", "location", "contact_name"].map((column) => `${column}.ilike.${pattern}`).join(","));
    }
    const start = (page - 1) * REQUESTS_PER_PAGE;
    // The id breaks ties, so a request cannot appear on two pages or none.
    return query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(start, start + REQUESTS_PER_PAGE - 1);
  };

  const { page, result } = await readPageOrFirst(readPage, input.page);
  requireNoError(result.error, "List requests");

  const rows = (result.data ?? []) as SupabaseRow[];
  if (rows.length === 0) return { items: [], total: result.count ?? 0, page };

  // One read per table for the whole page, never one per row.
  const requestIds = rows.map((row) => asString(row.id));
  const approvedIds = rows.filter((row) => row.status === "approved").map((row) => asString(row.id));
  const duplicateOfIds = rows.filter((row) => row.status === "duplicate" && row.duplicate_of_ticket_id).map((row) => asString(row.duplicate_of_ticket_id));
  const tickets = () => client.from("tickets").select("id, request_id, status").eq("workspace_id", workspaceId);
  const noRows = { data: [], error: null };
  const [triages, approved, originals] = await Promise.all([
    client.from("ai_triage_results").select("request_id, title").eq("workspace_id", workspaceId).in("request_id", requestIds).order("created_at", { ascending: false }),
    approvedIds.length > 0 ? tickets().in("request_id", approvedIds) : noRows,
    duplicateOfIds.length > 0 ? tickets().in("id", duplicateOfIds) : noRows,
  ]);
  requireNoError(triages.error, "List request titles");
  requireNoError(approved.error, "List request tickets");
  requireNoError(originals.error, "List original tickets");

  // Newest first, so the first title seen for a request is its latest.
  const titles = new Map<string, string>();
  for (const row of (triages.data ?? []) as SupabaseRow[]) {
    const id = asString(row.request_id);
    if (!titles.has(id)) titles.set(id, asString(row.title));
  }
  const toTicket = (row: SupabaseRow) => ({ id: asString(row.id), status: asTicketStatus(row.status) });
  const ticketByRequest = new Map(((approved.data ?? []) as SupabaseRow[]).map((row) => [asString(row.request_id), toTicket(row)]));
  const ticketById = new Map(((originals.data ?? []) as SupabaseRow[]).map((row) => [asString(row.id), toTicket(row)]));

  return {
    items: rows.map((row) => ({
      id: asString(row.id),
      title: titles.get(asString(row.id)),
      description: asString(row.description),
      location: asString(row.location),
      contactName: asString(row.contact_name),
      status: asString(row.status) as RequestStatus,
      ticket: row.status === "duplicate" ? ticketById.get(asString(row.duplicate_of_ticket_id)) : ticketByRequest.get(asString(row.id)),
      createdAt: asString(row.created_at),
    })),
    total: result.count ?? rows.length,
    page,
  };
}

// Posts to a request's conversation. `author.isStaff` must come from the caller's
// workspace role. A requester can only post on their own request, and only staff can
// put one on hold; post_request_message enforces both again under a row lock.
export async function postRequestMessage(
  input: { requestId: string; body: string; askForInfo: boolean },
  workspaceId: string,
  author: { id: string; name: string; isStaff: boolean },
) {
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();
  const askForInfo = author.isStaff && input.askForInfo;

  const { data, error } = await client.rpc("post_request_message", {
    target_workspace_id: workspaceId,
    target_request_id: input.requestId,
    target_author_id: author.id,
    target_author_name: author.name,
    target_body: input.body,
    target_from_staff: author.isStaff,
    target_ask_for_info: askForInfo,
  });
  requireNoError(error, "Post request message");

  const [result] = (data ?? []) as SupabaseRow[];
  if (!result) throw new PublicError(askForInfo ? REQUEST_ALREADY_REVIEWED_MESSAGE : "Request not found.");

  // The message is saved. A failure from here on must not look like a failed send, or
  // the author would post it twice.
  const ownerId = result.owner_user_id ? asString(result.owner_user_id) : undefined;
  // Only the person reporting the issue. An admin asking "is it leaking?" is not a report.
  const hazard = author.id === ownerId && mentionsHazard(input.body);
  // On its own and first, so no activity or notification failure can skip it.
  if (hazard && isOpenRequest(asString(result.next_status) as RequestStatus)) {
    await raiseTriageForHazard(client, input.requestId, workspaceId);
  }

  try {
    if (result.next_status !== result.previous_status) {
      // Records that the hold changed, never what was said.
      await addActivity(client, {
        workspaceId,
        requestId: input.requestId,
        action: askForInfo ? "More information requested" : "Information provided",
        actor: author.name,
        details: askForInfo ? "Waiting for the requester to reply." : "Returned to the review queue.",
      });
    }

    if (author.id !== ownerId) {
      await notifyRequesterOfMessage(client, {
        workspaceId,
        requestId: input.requestId,
        requesterUserId: ownerId,
        actorName: author.name,
        askForInfo,
      });
    } else {
      const { data: ticket, error: ticketError } = await client
        .from("tickets")
        .select("id, assignee_user_id")
        .eq("workspace_id", workspaceId)
        .eq("request_id", input.requestId)
        .maybeSingle();
      requireNoError(ticketError, "Get ticket for message");
      const row = ticket as SupabaseRow | null;
      await notifyStaffOfMessage(client, {
        workspaceId,
        requestId: input.requestId,
        ticketId: row ? asString(row.id) : undefined,
        assigneeUserId: row?.assignee_user_id ? asString(row.assignee_user_id) : undefined,
        actorName: author.name,
        actorUserId: author.id,
        hazard,
      });
    }
  } catch (followUpError) {
    captureOperationalError(followUpError, { area: "request_message_follow_up" });
  }
}

// Replies never go through triage, so the safety floor is applied to them here. The
// raise is a new result rather than an edit, which keeps the original on record and
// makes any review page that is already open out of date (see requireCurrentTriage).
// Only for undecided requests: once there is a ticket, its priority is the admin's.
async function raiseTriageForHazard(client: SupabaseClient, requestId: string, workspaceId: string) {
  try {
    const triage = await getLatestTriage(client, requestId, workspaceId);
    if (!triage || priorityRank(triage.priority) >= priorityRank("high")) return;

    const { error } = await client.from("ai_triage_results").insert(
      triageToRow({
        ...triage,
        id: await nextEntityId(client, "TRI", workspaceId),
        priority: "high",
        priorityReasoning: `A reply mentioned a possible safety hazard, so this was raised from ${triage.priority} to high. Earlier reasoning: ${triage.priorityReasoning}`,
        createdAt: now(),
      })
    );
    requireNoError(error, "Raise triage priority");

    await addActivity(client, {
      workspaceId,
      requestId,
      action: "Priority raised",
      actor: "System",
      details: `Raised from ${triage.priority} to high because a reply mentioned a possible safety hazard.`,
    });
  } catch (error) {
    captureOperationalError(error, { area: "reply_hazard" });
  }
}

async function listLinkedRequests(client: SupabaseClient, ticketId: string, workspaceId: string): Promise<(LinkedRequest & { requesterUserId?: string })[]> {
  const { data, error } = await client
    .from("requests")
    .select("id, description, contact_name, requester_user_id")
    .eq("workspace_id", workspaceId)
    .eq("status", "duplicate")
    .eq("duplicate_of_ticket_id", ticketId)
    .order("created_at", { ascending: false });
  requireNoError(error, "List linked requests");
  return ((data ?? []) as SupabaseRow[]).map((row) => ({
    id: asString(row.id),
    description: asString(row.description),
    contactName: asString(row.contact_name),
    requesterUserId: row.requester_user_id ? asString(row.requester_user_id) : undefined,
  }));
}

// Keeps the people whose request was closed as a duplicate up to date on the ticket
// they cannot open. Best-effort, like every notification.
async function notifyLinkedRequesters(client: SupabaseClient, ticket: TicketRecord, toStatus: TicketStatus, actor: { id?: string; name: string }) {
  try {
    const recipients = new Map<string, string>();
    for (const request of await listLinkedRequests(client, ticket.id, ticket.workspaceId)) {
      const userId = request.requesterUserId;
      // The ticket's own requester already gets the ticket notification.
      if (!userId || userId === actor.id || userId === ticket.requesterUserId || recipients.has(userId)) continue;
      recipients.set(userId, request.id);
    }
    await notifyDuplicateStatusChanged(client, {
      workspaceId: ticket.workspaceId,
      toStatus,
      actorName: actor.name,
      recipients: [...recipients].map(([userId, requestId]) => ({ userId, requestId })),
    });
  } catch (error) {
    captureOperationalError(error, { area: "duplicate_follow_up" });
  }
}

export async function getVisibleRequestAttachment(attachmentId: string, requesterUserId: string | undefined, workspaceId = DEMO_WORKSPACE_ID) {
  const client = getSupabaseAdminClient();
  if (!client) return undefined;

  const { data, error } = await client
    .from("request_attachments")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", attachmentId)
    .maybeSingle();
  requireNoError(error, "Get request attachment");
  if (!data) return undefined;

  const attachment = attachmentFromRow(data as SupabaseRow);
  if (requesterUserId) {
    const { data: requestData, error: requestError } = await client
      .from("requests")
      .select("requester_user_id")
      .eq("workspace_id", workspaceId)
      .eq("id", attachment.requestId)
      .maybeSingle();
    requireNoError(requestError, "Get attachment request");
    if (!requestData || asString((requestData as SupabaseRow).requester_user_id) !== requesterUserId) return undefined;
  }

  return attachment;
}

export async function getLatestRequestBundle(requesterUserId?: string, workspaceId = DEMO_WORKSPACE_ID) {
  const client = getSupabaseAdminClient();
  if (!client) return undefined;

  let query = client.from("requests").select("id").eq("workspace_id", workspaceId);
  if (requesterUserId) {
    query = query.eq("requester_user_id", requesterUserId);
  }
  const { data, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
  requireNoError(error, "Get latest request");

  return data ? getRequestBundle(asString((data as SupabaseRow).id), requesterUserId, workspaceId) : undefined;
}

export const TICKETS_PER_PAGE = 10;

// One page of tickets, filtered, sorted, and counted by the database. Pass
// `requesterUserId` for requesters so they only list their own. `term` must already be
// sanitized by globalSearchQuerySchema, and assignee ids must come from the workspace's
// members, because both are interpolated into PostgREST `or()` filters.
export async function listTickets(filter: TicketListFilter, workspaceId: string): Promise<{ items: TicketListItem[]; total: number; page: number }> {
  const client = getSupabaseAdminClient();
  if (!client) return { items: [], total: 0, page: 1 };

  const agingBefore = agingTicketCutoff();
  const overdueBefore = now();
  const readPage = (page: number) => {
    let query = client
      .from("tickets")
      .select("id, title, department, assignee_user_id, location, status, priority, updated_at, due_at", { count: "exact" })
      .eq("workspace_id", workspaceId);
    if (filter.requesterUserId) query = query.eq("requester_user_id", filter.requesterUserId);

    if (filter.status === "active") query = query.in("status", [...activeTicketStatuses]);
    else if (filter.status === "resolved") query = query.in("status", [...finishedTicketStatuses]);
    else if (filter.status === "resolved-only") query = query.eq("status", "resolved");
    else if (filter.status) query = query.eq("status", filter.status);

    if (filter.priority === "urgent") query = query.in("priority", [...urgentPriorities]);
    else if (filter.priority) query = query.eq("priority", filter.priority);

    if (filter.department) query = query.eq("department", filter.department);
    if (filter.aging) query = query.lt("created_at", agingBefore);
    if (filter.overdue) query = query.in("status", [...activeTicketStatuses]).lt("due_at", overdueBefore);

    if (filter.assignee && "id" in filter.assignee) {
      query = query.eq("assignee_user_id", filter.assignee.id);
    } else if (filter.assignee?.noneOf.length) {
      query = query.or(`assignee_user_id.is.null,assignee_user_id.not.in.(${filter.assignee.noneOf.join(",")})`);
    }
    // Separate or() calls are combined with AND.
    if (filter.term) {
      const pattern = `"%${filter.term}%"`;
      query = query.or(["id", "title", "description", "location"].map((column) => `${column}.ilike.${pattern}`).join(","));
    }

    if (filter.sort === "priority") query = query.order("priority_rank", { ascending: false }).order("created_at", { ascending: true });
    else if (filter.sort === "due") query = query.order("due_at", { ascending: true, nullsFirst: false });
    else if (filter.sort === "updated") query = query.order("updated_at", { ascending: false });
    else query = query.order("created_at", { ascending: filter.sort === "oldest" });

    const start = (page - 1) * TICKETS_PER_PAGE;
    // The id breaks ties, so a ticket cannot appear on two pages or none.
    return query.order("id", { ascending: false }).range(start, start + TICKETS_PER_PAGE - 1);
  };

  const { page, result } = await readPageOrFirst(readPage, filter.page);
  requireNoError(result.error, "List tickets");

  const rows = (result.data ?? []) as SupabaseRow[];
  return {
    items: rows.map((row) => ({
      id: asString(row.id),
      title: asString(row.title),
      department: asDepartment(row.department),
      assigneeUserId: row.assignee_user_id ? asString(row.assignee_user_id) : undefined,
      location: asString(row.location),
      status: asTicketStatus(row.status),
      priority: asPriority(row.priority),
      updatedAt: asString(row.updated_at),
      dueAt: row.due_at ? asString(row.due_at) : undefined,
    })),
    total: result.count ?? rows.length,
    page,
  };
}

// An admin can rewrite the AI's summary at approval, and the ticket keeps only the
// rewritten text. Whitespace is ignored because a textarea submits CRLF line breaks,
// which would otherwise flag an untouched summary as edited.
export function triageSummaryEdited(aiSummary: string | undefined, ticketSummary: string) {
  if (aiSummary === undefined) return false;
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  return normalize(aiSummary) !== normalize(ticketSummary);
}

export async function getTicketDetail(ticketId: string, requesterUserId?: string, workspaceId = DEMO_WORKSPACE_ID) {
  const client = getSupabaseAdminClient();
  if (!client) return undefined;

  let query = client.from("tickets").select("*").eq("workspace_id", workspaceId).eq("id", ticketId);
  if (requesterUserId) {
    query = query.eq("requester_user_id", requesterUserId);
  }
  const { data, error } = await query.maybeSingle();
  requireNoError(error, "Get ticket");
  if (!data) return undefined;

  const ticket = ticketFromRow(data as SupabaseRow);
  const [{ data: activityData, error: activityError }, { data: notesData, error: notesError }, triage, attachments, candidates, messages, linkedRequests] = await Promise.all([
    client.from("ticket_activity").select("*").eq("workspace_id", workspaceId).eq("ticket_id", ticket.id).order("created_at", { ascending: false }),
    // Internal notes are for admins and owners. A requester-scoped read never loads them.
    requesterUserId
      ? { data: [], error: null }
      : client.from("ticket_notes").select("*").eq("workspace_id", workspaceId).eq("ticket_id", ticket.id).order("created_at", { ascending: false }),
    ticket.requestId ? getLatestTriage(client, ticket.requestId, workspaceId) : undefined,
    // Files are stored against the request, so a ticket shows the ones its request came with.
    ticket.requestId ? listRequestAttachmentsFromClient(client, ticket.requestId, workspaceId) : [],
    // A requester may only open their own tickets, so those are all they are matched against.
    fetchSimilarityCandidates(client, workspaceId, requesterUserId),
    ticket.requestId ? listRequestMessages(client, ticket.requestId, workspaceId) : [],
    // Other people's requests, so a requester-scoped read never loads them.
    requesterUserId ? [] : listLinkedRequests(client, ticket.id, workspaceId),
  ]);
  requireNoError(activityError, "Get ticket activity");
  requireNoError(notesError, "Get ticket notes");
  const similarTickets = rankSimilarTickets(candidates, `${ticket.title} ${ticket.description} ${ticket.location}`, ticket.id, ticket.department);

  return {
    ticket,
    // What triage suggested. The ticket's own priority can differ once an admin
    // overrides it at approval or edits it later, while priorityReasoning still argues
    // for this one.
    suggestedPriority: triage?.priority,
    // Undefined for a ticket made without a triage.
    triageSource: triage?.source,
    summaryEdited: triageSummaryEdited(triage?.summary, ticket.triageSummary),
    activity: ((activityData ?? []) as SupabaseRow[]).map(activityFromRow),
    notes: ((notesData ?? []) as SupabaseRow[]).map(noteFromRow),
    attachments,
    messages,
    linkedRequests,
    similarTickets,
  };
}

// Backs the global search palette. `term` must already be sanitized by
// globalSearchQuerySchema: it is interpolated into a PostgREST `or()` filter. Pass
// `requesterUserId` for requesters so they only find their own tickets.
export async function searchTickets(term: string, requesterUserId: string | undefined, workspaceId: string, limit = 8): Promise<GlobalSearchTicket[]> {
  const client = getSupabaseAdminClient();
  if (!client) return [];

  const pattern = `"%${term}%"`;
  let query = client
    .from("tickets")
    .select("id, title, status, priority")
    .eq("workspace_id", workspaceId)
    .or(["id", "title", "description", "location"].map((column) => `${column}.ilike.${pattern}`).join(","));
  if (requesterUserId) {
    query = query.eq("requester_user_id", requesterUserId);
  }
  const { data, error } = await query.order("updated_at", { ascending: false }).limit(limit);
  requireNoError(error, "Search tickets");

  return ((data ?? []) as SupabaseRow[]).map((row) => ({
    id: asString(row.id),
    title: asString(row.title),
    status: asTicketStatus(row.status),
    priority: asPriority(row.priority),
  }));
}

// Saves a model call when someone sends the same request again. Only their own drafts
// are reused, so nobody reads reasoning written for someone else, and only AI drafts,
// so an identical request after an outage goes back to the AI.
export async function findReusableTriageDraft(input: RequestSubmission, requesterUserId: string, workspaceId: string): Promise<TriageDraft | undefined> {
  const client = getSupabaseAdminClient();
  if (!client) return undefined;

  const { data, error } = await client
    .from("requests")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("requester_user_id", requesterUserId)
    .eq("description", input.description)
    .eq("location", input.location)
    .eq("urgency_note", input.urgencyNote)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  requireNoError(error, "Find reusable triage");

  if (!data) return undefined;

  // The first result, not the latest: a later one was raised by a reply on that
  // request, which says nothing about this one.
  const { data: triageData, error: triageError } = await client
    .from("ai_triage_results")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("request_id", asString((data as SupabaseRow).id))
    .eq("source", "groq")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  requireNoError(triageError, "Get reusable triage");
  if (!triageData) return undefined;

  const triage = triageFromRow(triageData as SupabaseRow);
  return {
    source: triage.source,
    title: triage.title,
    category: triage.category,
    priority: triage.priority,
    department: triage.department,
    summary: triage.summary,
    priorityReasoning: triage.priorityReasoning,
    similarTicketIds: [],
  };
}

export async function approveRequest(input: {
  requestId: string;
  triageId: string;
  title: string;
  priority: Priority;
  department: Department;
  assigneeUserId?: string;
  summary: string;
  note?: string;
}, workspaceId = DEMO_WORKSPACE_ID, actor?: { id: string; name: string }) {
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();

  const { data: requestData, error: requestError } = await client
    .from("requests")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", input.requestId)
    .maybeSingle();
  requireNoError(requestError, "Get request for approval");

  const triage = await getLatestTriage(client, input.requestId, workspaceId);
  if (!requestData || !triage) throw new Error("Request not found.");

  const { data: existingData, error: existingError } = await client
    .from("tickets")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("request_id", input.requestId)
    .maybeSingle();
  requireNoError(existingError, "Check existing ticket");
  if (existingData) return ticketFromRow(existingData as SupabaseRow);

  // A rejected or duplicate request stays decided. "approved" with no ticket is an
  // approval whose ticket insert failed, which a retry is allowed to finish.
  const request = requestFromRow(requestData as SupabaseRow);
  if (!isOpenRequest(request.status) && request.status !== "approved") {
    throw new PublicError(REQUEST_ALREADY_REVIEWED_MESSAGE);
  }
  if (triage.id !== input.triageId) throw new PublicError(REQUEST_TRIAGE_CHANGED_MESSAGE);

  // Checked before anything is written, so a bad assignee cannot leave the request
  // approved with no ticket behind it.
  const assignee = input.assigneeUserId ? await requireAssignableWorkspaceMember(workspaceId, input.assigneeUserId) : undefined;

  const timestamp = now();
  const ticket: TicketRecord = {
    id: await nextEntityId(client, "TRG", workspaceId),
    workspaceId,
    requestId: request.id,
    requesterUserId: request.requesterUserId,
    assigneeUserId: assignee?.id,
    title: input.title,
    description: request.description,
    location: request.location,
    contactName: request.contactName,
    urgencyNote: request.urgencyNote,
    status: "new",
    priority: input.priority,
    department: input.department,
    category: triage.category,
    triageSummary: input.summary,
    priorityReasoning: triage.priorityReasoning,
    resolutionNotes: "",
    createdAt: timestamp,
    updatedAt: timestamp,
    dueAt: ticketDueAt(input.priority, timestamp),
  };

  // Only while the request is still undecided (or is the unfinished approval read
  // above), so a reject or duplicate that lands in between wins instead of leaving a
  // rejected request with a ticket. A reply moving it out of needs-info does not block.
  const { data: updatedRequest, error: updateError } = await client
    .from("requests")
    .update({ status: "approved", reviewed_at: timestamp })
    .eq("workspace_id", workspaceId)
    .eq("id", request.id)
    .in("status", request.status === "approved" ? ["approved"] : [...openRequestStatuses])
    .select("id")
    .maybeSingle();
  requireNoError(updateError, "Approve request");
  if (!updatedRequest) throw new PublicError(REQUEST_ALREADY_REVIEWED_MESSAGE);

  const { error: insertError } = await client.from("tickets").insert(ticketToRow(ticket));
  if (insertError) {
    // A concurrent approval may have created the ticket between our existence
    // check and this insert. The unique index on (workspace_id, request_id)
    // turns that race into a 23505; treat it as idempotent by returning the
    // ticket the winning request already created.
    if ((insertError as { code?: string }).code === "23505") {
      const { data: racedData, error: racedError } = await client
        .from("tickets")
        .select("*")
        .eq("workspace_id", workspaceId)
        .eq("request_id", request.id)
        .maybeSingle();
      requireNoError(racedError, "Load concurrently created ticket");
      if (racedData) return ticketFromRow(racedData as SupabaseRow);
    }
    requireNoError(insertError, "Create ticket");
  }

  const decisionNote = input.note?.trim();
  await Promise.all([
    addActivity(client, {
      workspaceId,
      ticketId: ticket.id,
      requestId: request.id,
      action: "Ticket approved",
      actor: actor?.name || "Admin",
      details: `Approved as ${ticket.priority} priority for ${ticket.department}.${assignee ? ` Assigned to ${assignee.name}.` : ""}${decisionNote ? ` Note: ${decisionNote}` : ""}`,
      createdAt: timestamp,
    }),
    notifyRequestDecision(client, {
      workspaceId,
      requestId: request.id,
      requesterUserId: request.requesterUserId,
      decision: "approved",
      actorName: actor?.name || "An admin",
      actorUserId: actor?.id,
      ticketId: ticket.id,
    }),
    assignee
      ? notifyTicketAssigned(client, {
          workspaceId,
          ticketId: ticket.id,
          ticketTitle: ticket.title,
          assigneeUserId: assignee.id,
          actorName: actor?.name || "An admin",
          actorUserId: actor?.id,
        })
      : undefined,
  ]);

  return ticket;
}

export async function rejectRequest(input: { requestId: string; triageId: string; note: string }, workspaceId = DEMO_WORKSPACE_ID, actor?: { id: string; name: string }) {
  const { requestId, note } = input;
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();
  await requireCurrentTriage(client, requestId, workspaceId, input.triageId);
  const timestamp = now();

  const { data, error } = await client
    .from("requests")
    // The reason is saved with the status, so a request is never rejected without one.
    .update({ status: "rejected", decision_note: note, reviewed_at: timestamp })
    .eq("workspace_id", workspaceId)
    .eq("id", requestId)
    // Only an undecided request can be rejected. Without this an approved request
    // could be flipped to rejected while its ticket lived on.
    .in("status", [...openRequestStatuses])
    .select("id, requester_user_id")
    .maybeSingle();
  requireNoError(error, "Reject request");
  if (!data) throw new PublicError(REQUEST_ALREADY_REVIEWED_MESSAGE);

  await Promise.all([
    addActivity(client, {
      workspaceId,
      requestId,
      action: "Request rejected",
      actor: actor?.name || "Admin",
      details: `Request rejected during human review. Note: ${note}`,
      createdAt: timestamp,
    }),
    notifyRequestDecision(client, {
      workspaceId,
      requestId,
      requesterUserId: (data as SupabaseRow).requester_user_id ? asString((data as SupabaseRow).requester_user_id) : undefined,
      decision: "rejected",
      actorName: actor?.name || "An admin",
      actorUserId: actor?.id,
    }),
  ]);
}

export async function markDuplicate(input: { requestId: string; triageId: string; duplicateOfTicketId: string }, workspaceId = DEMO_WORKSPACE_ID, actor?: { id: string; name: string }) {
  const { requestId, duplicateOfTicketId } = input;
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();
  const timestamp = now();
  await Promise.all([
    requireWorkspaceTicket(client, duplicateOfTicketId, workspaceId),
    requireCurrentTriage(client, requestId, workspaceId, input.triageId),
  ]);

  const { data, error } = await client
    .from("requests")
    .update({ status: "duplicate", duplicate_of_ticket_id: duplicateOfTicketId, reviewed_at: timestamp })
    .eq("workspace_id", workspaceId)
    .eq("id", requestId)
    // Same rule as rejecting: only an undecided request can be closed as a duplicate.
    .in("status", [...openRequestStatuses])
    .select("id, requester_user_id")
    .maybeSingle();
  requireNoError(error, "Mark request duplicate");
  if (!data) throw new PublicError(REQUEST_ALREADY_REVIEWED_MESSAGE);

  await Promise.all([
    addActivity(client, {
      workspaceId,
      requestId,
      action: "Marked duplicate",
      actor: actor?.name || "Admin",
      details: `Marked as duplicate of ${duplicateOfTicketId}.`,
      createdAt: timestamp,
    }),
    notifyRequestDecision(client, {
      workspaceId,
      requestId,
      requesterUserId: (data as SupabaseRow).requester_user_id ? asString((data as SupabaseRow).requester_user_id) : undefined,
      decision: "duplicate",
      actorName: actor?.name || "An admin",
      actorUserId: actor?.id,
    }),
  ]);
}

// resolved_at and closed_at describe the ticket's current state, not its history. A
// ticket moved back to an active status drops both, otherwise a reopened ticket keeps
// counting as resolved in the dashboard's average resolution time and 7-day trend.
// The first resolve or close time is kept while the ticket stays in that state.
export function ticketStatusTimestamps(
  status: TicketStatus,
  current: { resolvedAt?: string | null; closedAt?: string | null },
  timestamp: string,
) {
  const resolvedAt = current.resolvedAt ?? null;
  const closedAt = current.closedAt ?? null;

  if (status === "resolved") return { resolvedAt: resolvedAt ?? timestamp, closedAt: null };
  if (status === "closed") return { resolvedAt, closedAt: closedAt ?? timestamp };
  return { resolvedAt: null, closedAt: null };
}

export async function updateTicket(input: {
  ticketId: string;
  expectedUpdatedAt: string;
  status: TicketStatus;
  priority: Priority;
  department: Department;
  assigneeUserId: string;
  resolutionNotes: string;
  note: string;
}, workspaceId = DEMO_WORKSPACE_ID, actor = "Admin", actorUserId?: string) {
  assertWorkspaceMutable(workspaceId);
  const client = requireSupabaseAdminClient();
  const { data, error } = await client.from("tickets").select("*").eq("workspace_id", workspaceId).eq("id", input.ticketId).maybeSingle();
  requireNoError(error, "Get ticket for update");
  if (!data) throw new Error("Ticket not found.");

  const ticket = ticketFromRow(data as SupabaseRow);
  if (ticket.updatedAt !== input.expectedUpdatedAt) throw new PublicError(TICKET_CHANGED_MESSAGE);

  const timestamp = now();
  const changes: string[] = [];
  const statusChanged = ticket.status !== input.status;
  const { resolvedAt, closedAt } = ticketStatusTimestamps(input.status, ticket, timestamp);
  // Left out of the activity feed, which the requester reads.
  const dueAt = nextTicketDueAt(ticket, input, timestamp);

  if (statusChanged) {
    changes.push(`Status changed from ${ticket.status} to ${input.status}.`);
  }

  if (ticket.priority !== input.priority) {
    changes.push(`Priority changed from ${ticket.priority} to ${input.priority}.`);
  }

  if (ticket.department !== input.department) {
    changes.push(`Department changed from ${ticket.department} to ${input.department}.`);
  }

  // The assignee is only looked up, and only written, when it actually changes, so an
  // ordinary save costs no extra query. An empty id unassigns the ticket.
  const assigneeChanged = (ticket.assigneeUserId ?? "") !== input.assigneeUserId;
  const assignee = assigneeChanged && input.assigneeUserId
    ? await requireAssignableWorkspaceMember(workspaceId, input.assigneeUserId)
    : undefined;
  if (assigneeChanged) {
    changes.push(assignee ? `Assigned to ${assignee.name}.` : "Unassigned.");
  }

  if (ticket.resolutionNotes !== input.resolutionNotes) {
    changes.push("Resolution notes updated.");
  }

  const { data: updatedData, error: updateError } = await client
    .from("tickets")
    .update({
      status: input.status,
      priority: input.priority,
      department: input.department,
      ...(assigneeChanged ? { assignee_user_id: assignee?.id ?? null } : {}),
      resolution_notes: input.resolutionNotes,
      updated_at: timestamp,
      resolved_at: resolvedAt,
      closed_at: closedAt,
      ...(dueAt !== ticket.dueAt ? { due_at: dueAt ?? null } : {}),
    })
    .eq("workspace_id", workspaceId)
    .eq("id", ticket.id)
    // The check above reads, this one decides: of two saves racing from the same
    // version, only the first still matches.
    .eq("updated_at", ticket.updatedAt)
    .select("*")
    .maybeSingle();
  requireNoError(updateError, "Update ticket");
  if (!updatedData) throw new PublicError(TICKET_CHANGED_MESSAGE);

  // Written only after the save is accepted, so a refused save or a double-click
  // never leaves a note behind. If the note fails, the ticket change is still logged
  // and announced below before the admin is told.
  let noteFailed = false;
  if (input.note) {
    try {
      const note: TicketNoteRecord = {
        id: await nextEntityId(client, "NOTE", workspaceId),
        workspaceId,
        ticketId: ticket.id,
        actor,
        body: input.note,
        createdAt: timestamp,
      };
      const { error: noteError } = await client.from("ticket_notes").insert(noteToRow(note));
      requireNoError(noteError, "Add ticket note");
      // The note itself is stored in ticket_notes, which only admins and owners read.
      // The activity feed is shown to the requester too, so it records that a note was
      // added and never what it says.
      changes.push(INTERNAL_NOTE_ACTIVITY_TEXT);
    } catch (error) {
      noteFailed = true;
      captureOperationalError(error, { area: "ticket_note" });
    }
  }

  await Promise.all([
    changes.length > 0
      ? addActivity(client, {
          workspaceId,
          ticketId: ticket.id,
          requestId: ticket.requestId,
          action: "Ticket updated",
          actor,
          details: changes.join(" "),
          createdAt: timestamp,
        })
      : undefined,
    statusChanged
      ? notifyTicketStatusChanged(client, {
          workspaceId,
          ticketId: ticket.id,
          requesterUserId: ticket.requesterUserId,
          fromStatus: ticket.status,
          toStatus: input.status,
          actorName: actor,
          actorUserId,
        })
      : undefined,
    statusChanged ? notifyLinkedRequesters(client, ticket, input.status, { id: actorUserId, name: actor }) : undefined,
    assignee
      ? notifyTicketAssigned(client, {
          workspaceId,
          ticketId: ticket.id,
          ticketTitle: ticket.title,
          assigneeUserId: assignee.id,
          actorName: actor,
          actorUserId,
        })
      : undefined,
  ]);

  if (noteFailed) throw new PublicError(TICKET_NOTE_FAILED_MESSAGE);
  return ticketFromRow(updatedData as SupabaseRow);
}

const MEMBER_UNASSIGN_REASON = {
  left: "left the workspace",
  removed: "was removed from the workspace",
  demoted: "is now a requester",
} as const;

// A member who leaves, is removed, or is demoted to requester can no longer open the
// tickets assigned to them, so those go back to unassigned, and each one records why
// so its history does not just stop at "Assigned to". Best-effort, like
// notifications: the membership change has already happened and must not be reported
// as failed. Ticket pages treat an assignee who is not a current admin as unassigned,
// so a missed row here is never shown as a live assignment.
export async function unassignMemberTickets(workspaceId: string, memberUserId: string, reason: keyof typeof MEMBER_UNASSIGN_REASON) {
  try {
    const client = requireSupabaseAdminClient();
    const { data, error } = await client
      .from("tickets")
      .update({ assignee_user_id: null })
      .eq("workspace_id", workspaceId)
      .eq("assignee_user_id", memberUserId)
      .select("id, request_id");
    requireNoError(error, "Unassign member tickets");

    const rows = (data ?? []) as SupabaseRow[];
    if (rows.length === 0) return;

    const memberName = await getUserDisplayName(client, memberUserId);
    for (const row of rows) {
      await addActivity(client, {
        workspaceId,
        ticketId: asString(row.id),
        requestId: row.request_id ? asString(row.request_id) : undefined,
        action: "Ticket updated",
        actor: "System",
        details: `Unassigned because ${memberName} ${MEMBER_UNASSIGN_REASON[reason]}.`,
      });
    }
  } catch (error) {
    captureOperationalError(error, { area: "unassign_member_tickets" });
  }
}

// `viewer` is the admin looking at the dashboard, and the members a ticket can be
// assigned to, which can still be loading so it shares the wait with the reads here. Each ticket count follows the same rules as the list its card opens.
export async function getDashboardData(
  workspaceId = DEMO_WORKSPACE_ID,
  viewer: { userId: string; assigneeIds: string[] | Promise<string[]> } = { userId: "", assigneeIds: [] },
): Promise<DashboardData> {
  const client = getSupabaseAdminClient();
  if (!client) return emptyDashboardData();

  const trendDays = resolutionTrendDays();
  const trendStart = `"${trendDays[0].key}T00:00:00.000Z"`;
  // Finished tickets are only counted, or read for the last 7 days, so the dashboard
  // does not slow down as they build up.
  const [assigneeIds, active, finishedRecently, finishedResult, featuredReview, activityResult, newRequestsResult] = await Promise.all([
    viewer.assigneeIds,
    readAllRows(
      (afterId) =>
        client
          .from("tickets")
          .select("id, priority, department, assignee_user_id, due_at", { count: "exact" })
          .eq("workspace_id", workspaceId)
          .in("status", [...activeTicketStatuses])
          .gt("id", afterId)
          .order("id", { ascending: true })
          .limit(ROW_BATCH_SIZE),
      "List active tickets",
    ),
    readAllRows(
      (afterId) =>
        client
          .from("tickets")
          .select("id, resolved_at, closed_at", { count: "exact" })
          .eq("workspace_id", workspaceId)
          .or(`resolved_at.gte.${trendStart},and(resolved_at.is.null,closed_at.gte.${trendStart})`)
          .gt("id", afterId)
          .order("id", { ascending: true })
          .limit(ROW_BATCH_SIZE),
      "List recently finished tickets",
    ),
    client.from("tickets").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).in("status", [...finishedTicketStatuses]),
    getLatestNeedsReview(client, workspaceId),
    client.from("ticket_activity").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(20),
    client.from("requests").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "needs-review"),
  ]);
  requireNoError(finishedResult.error, "Count finished tickets");
  requireNoError(activityResult.error, "List recent activity");
  requireNoError(newRequestsResult.error, "Count new requests");

  const assignable = new Set(assigneeIds);
  const overdueBefore = Date.now();
  const countActive = (matches: (row: SupabaseRow) => boolean) => active.filter(matches).length;

  return {
    counts: {
      newRequests: newRequestsResult.count ?? 0,
      openTickets: active.length,
      urgent: countActive((row) => (urgentPriorities as readonly Priority[]).includes(asPriority(row.priority))),
      // Someone who can no longer be assigned tickets does not count as an assignee.
      unassigned: countActive((row) => !assignable.has(asString(row.assignee_user_id))),
      assignedToViewer: countActive((row) => Boolean(viewer.userId) && row.assignee_user_id === viewer.userId),
      overdue: countActive((row) => Boolean(row.due_at) && new Date(asString(row.due_at)).getTime() < overdueBefore),
      resolved: finishedResult.count ?? 0,
    },
    priorityDistribution: (["critical", "high", "medium", "low"] as Priority[]).map((priority) => ({
      priority,
      count: countActive((row) => row.priority === priority),
    })),
    departmentWorkload: countByDepartment(active),
    resolutionTrend: buildResolutionTrend(finishedRecently, trendDays),
    recentActivity: ((activityResult.data ?? []) as SupabaseRow[]).map(activityFromRow),
    featuredReview,
  };
}

function countByDepartment(rows: SupabaseRow[]) {
  const counts = new Map<Department, number>(defaultDepartments.map((department) => [department.id, 0]));
  for (const row of rows) {
    const department = asDepartment(row.department);
    counts.set(department, (counts.get(department) ?? 0) + 1);
  }
  return [...counts].map(([department, count]) => ({ department, count }));
}

// The last 7 days including today, by UTC day, so a ticket resolved today always lands
// in today's bucket.
function resolutionTrendDays(now = new Date()) {
  const labelFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (6 - i)));
    return { label: labelFormatter.format(date), key: date.toISOString().slice(0, 10) };
  });
}

function buildResolutionTrend(rows: SupabaseRow[], days: { label: string; key: string }[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const finishedAt = asString(row.resolved_at) || asString(row.closed_at);
    if (!finishedAt) continue;
    const key = new Date(finishedAt).toISOString().slice(0, 10);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return days.map(({ label, key }) => ({ label, resolved: counts.get(key) ?? 0 }));
}

// Duplicates are nearly always recent, so only the newest tickets are compared. This
// keeps the cost of opening a request or ticket the same however many a workspace has.
const SIMILARITY_CANDIDATE_LIMIT = 500;

type SimilarityCandidate = Pick<TicketRecord, "id" | "requestId" | "title" | "description" | "location" | "department" | "status" | "priority">;

async function fetchSimilarityCandidates(client: SupabaseClient, workspaceId: string, requesterUserId?: string): Promise<SimilarityCandidate[]> {
  let query = client
    .from("tickets")
    .select("id, request_id, title, description, location, department, status, priority")
    .eq("workspace_id", workspaceId);
  if (requesterUserId) {
    query = query.eq("requester_user_id", requesterUserId);
  }

  const { data, error } = await query.order("created_at", { ascending: false }).limit(SIMILARITY_CANDIDATE_LIMIT);
  requireNoError(error, "List similar ticket candidates");
  return ((data ?? []) as SupabaseRow[]).map((row) => ({
    id: asString(row.id),
    requestId: row.request_id ? asString(row.request_id) : undefined,
    title: asString(row.title),
    description: asString(row.description),
    location: asString(row.location),
    department: asDepartment(row.department),
    status: asTicketStatus(row.status),
    priority: asPriority(row.priority),
  }));
}

// PostgREST carries an in() list in the URL, so a long review queue is read in slices.
const REQUEST_ID_FILTER_CHUNK = 100;

async function selectByRequestIds(client: SupabaseClient, requestIds: string[], workspaceId: string) {
  const slices: string[][] = [];
  for (let start = 0; start < requestIds.length; start += REQUEST_ID_FILTER_CHUNK) {
    slices.push(requestIds.slice(start, start + REQUEST_ID_FILTER_CHUNK));
  }

  const results = await Promise.all(
    slices.map((slice) =>
      client.from("ai_triage_results").select("*").eq("workspace_id", workspaceId).in("request_id", slice).order("created_at", { ascending: false })
    )
  );
  return results.flatMap(({ data, error }) => {
    requireNoError(error, "List review triage results");
    return (data ?? []) as SupabaseRow[];
  });
}

// Words too common to say two reports are about the same thing. Each word is checked
// as written and as a stem, so "build" also covers "building".
const COMMON_WORDS = new Set(
  (
    "the and for are was has had not but with from that this they them their there here our your you can cannot could would should will " +
    "have been does did its into out off when while where which who what why how all any some one now just very also then than again after before " +
    "please help need issue problem request report team room build area near work"
  ).split(" ")
);

// Groups simple word forms, so "leaking" and "leaks" both match "leak".
function wordStem(word: string) {
  const stem = word.replace(/(?:ing|ed|s)$/, "");
  return stem.length >= 3 ? stem : word;
}

// The distinctive words in a text, keyed by stem, each with the word as it was written.
function distinctiveWords(text: string) {
  const words = new Map<string, string>();
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < 3) continue;
    const stem = wordStem(word);
    if (!COMMON_WORDS.has(word) && !COMMON_WORDS.has(stem) && !words.has(stem)) words.set(stem, word);
  }
  return words;
}

// One shared word is usually a coincidence.
const MIN_SHARED_WORDS = 2;

function rankSimilarTickets(
  tickets: SimilarityCandidate[],
  text: string,
  excludeId?: string,
  preferredDepartment?: Department,
): SimilarTicket[] {
  const words = distinctiveWords(text);
  if (words.size < MIN_SHARED_WORDS) return [];

  return tickets
    .filter((ticket) => ticket.id !== excludeId && ticket.requestId !== excludeId)
    .map((ticket) => {
      const ticketWords = distinctiveWords(`${ticket.title} ${ticket.description} ${ticket.location}`);
      const shared = [...words].filter(([stem]) => ticketWords.has(stem)).map(([, word]) => word);
      return { ticket, shared };
    })
    // The department never makes a match. It only breaks a tie between real ones.
    .filter(({ shared }) => shared.length >= MIN_SHARED_WORDS)
    .sort((a, b) =>
      b.shared.length - a.shared.length ||
      Number(b.ticket.department === preferredDepartment) - Number(a.ticket.department === preferredDepartment)
    )
    .slice(0, 4)
    .map(({ ticket, shared }) => ({
      id: ticket.id,
      title: ticket.title,
      status: ticket.status,
      priority: ticket.priority,
      department: ticket.department,
      reason: `Both mention: ${shared.slice(0, 3).join(", ")}`,
    }));
}
