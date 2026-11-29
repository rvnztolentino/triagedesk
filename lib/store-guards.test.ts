import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const REQUESTER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_REQUESTER_ID = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;

// One entry per database round trip, whether a table query or an RPC.
const roundTrips: { target: string; op: string; payload?: unknown; filters: Row; inFilters?: Record<string, unknown[]>; columns?: string; range?: [number, number]; or?: string[]; order?: string[] }[] = [];
let tables: Record<string, Row[]>;
// Makes the next writes to a table fail, for the partial-failure paths.
let failingInserts: Set<string>;
let failingDeletes: Record<string, { code: string; message: string }>;
// The most rows the API returns at once, whatever a query asks for.
let apiRowLimit: number;
// Runs just before an update is applied, to stand in for a competing save.
let beforeUpdate: ((table: string) => void) | undefined;

function from(table: string) {
  const inFilters: Record<string, unknown[]> = {};
  const trip = { target: table, op: "select", payload: undefined as unknown, filters: {} as Row, inFilters, columns: undefined as string | undefined, range: undefined as [number, number] | undefined, or: undefined as string[] | undefined, order: undefined as string[] | undefined };
  let single = false;
  let head = false;
  let limit: number | undefined;
  // Filters beyond eq() and in(), each applied for real.
  const tests: ((row: Row) => boolean)[] = [];

  const run = () => {
    roundTrips.push(trip);
    if (trip.op === "insert") return { data: null, error: failingInserts.has(table) ? { message: "insert failed" } : null };
    if (trip.op === "update") beforeUpdate?.(table);
    const rows = (tables[table] ?? []).filter(
      (row) =>
        Object.entries(trip.filters).every(([column, value]) => !(column in row) || row[column] === value) &&
        Object.entries(inFilters).every(([column, values]) => !(column in row) || values.includes(row[column])) &&
        tests.every((test) => test(row)),
    );
    if (head) return { data: null, count: rows.length, error: null };
    if (trip.op === "update") {
      const updated = rows.map((row) => ({ ...row, ...(trip.payload as Row) }));
      return { data: single ? updated[0] ?? null : updated, error: null };
    }
    if (trip.range) {
      const [start, end] = trip.range;
      // What PostgREST does with a page past the end.
      if (start > 0 && start >= rows.length) return { data: null, count: null, error: { code: "PGRST103", message: "Requested range not satisfiable" } };
      return { data: rows.slice(start, end + 1), count: rows.length, error: null };
    }
    if (trip.op === "delete" && failingDeletes[table]) return { data: null, error: failingDeletes[table] };
    if (limit !== undefined && !single) {
      // Batches are read in id order, and the API may return fewer rows than asked for.
      const ordered = tests.length > 0 ? [...rows].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1)) : rows;
      return { data: ordered.slice(0, Math.min(limit, apiRowLimit)), count: rows.length, error: null };
    }
    return { data: single ? rows[0] ?? null : rows, error: null };
  };

  const chain: Record<string, unknown> = {
    select: (columns?: string, options?: { head?: boolean }) => {
      trip.columns = columns;
      if (options?.head) head = true;
      return chain;
    },
    order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => {
      const nulls = options?.nullsFirst === false ? ":nulls-last" : "";
      trip.order = [...(trip.order ?? []), `${column}:${options?.ascending === false ? "desc" : "asc"}${nulls}`];
      return chain;
    },
    limit: (count: number) => {
      limit = count;
      return chain;
    },
    gt: (column: string, value: string) => {
      tests.push((row) => String(row[column]) > value);
      return chain;
    },
    lt: (column: string, value: string) => {
      // As in SQL, a missing value is never less than anything.
      tests.push((row) => row[column] != null && String(row[column]) < value);
      return chain;
    },
    range: (start: number, end: number) => {
      trip.range = [start, end];
      return chain;
    },
    not: () => chain,
    or: (expression: string) => {
      trip.or = [...(trip.or ?? []), expression];
      const notIn = expression.match(/^assignee_user_id\.is\.null,assignee_user_id\.not\.in\.\((.*)\)$/);
      const since = expression.match(/^resolved_at\.gte\."(.+?)",and\(resolved_at\.is\.null,closed_at\.gte\."\1"\)$/);
      if (notIn) tests.push((row) => !row.assignee_user_id || !notIn[1].split(",").includes(String(row.assignee_user_id)));
      if (since) tests.push((row) => String((row.resolved_at ?? row.closed_at) || "") >= since[1]);
      return chain;
    },
    eq: (column: string, value: unknown) => {
      trip.filters[column] = value;
      return chain;
    },
    in: (column: string, values: unknown[]) => {
      inFilters[column] = values;
      return chain;
    },
    insert: (payload: unknown) => {
      trip.op = "insert";
      trip.payload = payload;
      return chain;
    },
    update: (payload: unknown) => {
      trip.op = "update";
      trip.payload = payload;
      return chain;
    },
    delete: () => {
      trip.op = "delete";
      return chain;
    },
    maybeSingle: () => {
      single = true;
      return Promise.resolve(run());
    },
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return chain;
}

let sequence = 5000;
// What post_request_message returns. Its own rules live in SQL, so here it only has to
// report an outcome.
let postedMessage: Row[];
const client = {
  from,
  rpc: vi.fn((name: string, args: Row) => {
    roundTrips.push({ target: `rpc:${name}`, op: "rpc", filters: args });
    if (name === "post_request_message") return Promise.resolve({ data: postedMessage, error: null } as { data: unknown; error: null });
    sequence += 1;
    return Promise.resolve({ data: `${String(args.target_prefix).replace("DEMO_", "")}-${sequence}`, error: null });
  }),
};

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdminClient: () => client,
  requireSupabaseAdminClient: () => client,
  getRuntimeSetupStatus: () => ({ missing: [] }),
  requestAttachmentBucket: () => "request-attachments",
}));
vi.mock("@/lib/monitoring", () => ({ captureOperationalError: vi.fn() }));

function request(id: string, overrides: Row = {}): Row {
  return {
    id,
    workspace_id: WORKSPACE_ID,
    requester_user_id: REQUESTER_ID,
    description: "The projector in the board room will not turn on.",
    location: "Board Room",
    contact_name: "Rina",
    urgency_note: "",
    status: "needs-review",
    created_at: "2026-06-01T08:00:00.000Z",
    ...overrides,
  };
}

function triage(id: string, requestId: string, overrides: Row = {}): Row {
  return {
    id,
    workspace_id: WORKSPACE_ID,
    request_id: requestId,
    source: "rules",
    title: "Projector issue at Board Room",
    category: "IT",
    priority: "medium",
    department: "it",
    summary: "IT should review the board room projector.",
    priority_reasoning: "Affects normal work without a safety risk.",
    similar_ticket_ids: [],
    created_at: "2026-06-01T08:01:00.000Z",
    ...overrides,
  };
}

function ticket(id: string, overrides: Row = {}): Row {
  return {
    id,
    workspace_id: WORKSPACE_ID,
    request_id: null,
    requester_user_id: REQUESTER_ID,
    assignee_user_id: null,
    title: "Projector issue at Board Room",
    description: "The projector in the board room will not turn on.",
    location: "Board Room",
    contact_name: "Rina",
    urgency_note: "",
    status: "open",
    priority: "medium",
    department: "it",
    category: "IT",
    triage_summary: "IT should review the board room projector.",
    priority_reasoning: "Affects normal work without a safety risk.",
    resolution_notes: "",
    created_at: "2026-06-01T09:00:00.000Z",
    updated_at: "2026-06-01T09:00:00.000Z",
    ...overrides,
  };
}

function tripsTo(target: string, op = "select") {
  return roundTrips.filter((trip) => trip.target === target && trip.op === op);
}

const admin = { id: "44444444-4444-4444-8444-444444444444", name: "Ana Reyes" };
const ticketUpdate = { ticketId: "TRG-1", expectedUpdatedAt: "2026-06-01T09:00:00.000Z", status: "open" as const, priority: "medium" as const, department: "it", assigneeUserId: "", resolutionNotes: "", note: "" };

beforeEach(() => {
  roundTrips.length = 0;
  failingInserts = new Set();
  failingDeletes = {};
  apiRowLimit = 1000;
  beforeUpdate = undefined;
  postedMessage = [];
  client.rpc.mockClear();
  tables = {
    workspaces: [{ id: WORKSPACE_ID, is_demo: false }],
    requests: [],
    ai_triage_results: [],
    tickets: [],
    request_attachments: [],
    request_messages: [],
    ticket_activity: [],
    ticket_notes: [],
    workspace_members: [],
    notifications: [],
  };
});

// Every count here is a database round trip. These pin the shape of the hot reads so
// a per-row query cannot creep back in unnoticed.
describe("store query budgets", () => {
  it("reads the review queue in a fixed number of queries, whatever its length", async () => {
    const { listReviewItems } = await import("./store");
    const counts: number[] = [];

    for (const size of [2, 6]) {
      roundTrips.length = 0;
      tables.requests = Array.from({ length: size }, (_, index) => request(`REQ-${index + 1}`));
      tables.ai_triage_results = tables.requests.map((row, index) => triage(`TRI-${index + 1}`, String(row.id)));
      tables.tickets = [ticket("TRG-1"), ticket("TRG-2")];

      expect(await listReviewItems(WORKSPACE_ID)).toHaveLength(size);
      counts.push(roundTrips.length);
    }

    // The queue shows neither files nor similar tickets, so it reads neither.
    expect(counts).toEqual([2, 2]);
  });

  it("puts the most urgent requests first, then the longest waiting", async () => {
    // Oldest first, the order the query asks for.
    tables.requests = [request("REQ-1"), request("REQ-2"), request("REQ-3"), request("REQ-4")];
    tables.ai_triage_results = [
      triage("TRI-1", "REQ-1", { priority: "low" }),
      triage("TRI-2", "REQ-2", { priority: "high" }),
      triage("TRI-3", "REQ-3", { priority: "critical" }),
      triage("TRI-4", "REQ-4", { priority: "high" }),
    ];
    const { listReviewItems } = await import("./store");

    expect((await listReviewItems(WORKSPACE_ID)).map((item) => item.request.id)).toEqual(["REQ-3", "REQ-2", "REQ-4", "REQ-1"]);
  });

  it("keeps each queued request's own latest triage", async () => {
    tables.requests = [request("REQ-1"), request("REQ-2")];
    // Newest first, the order the query asks for.
    tables.ai_triage_results = [
      triage("TRI-3", "REQ-1", { title: "Retriaged projector issue" }),
      triage("TRI-2", "REQ-2", { title: "Leak near the lobby" }),
      triage("TRI-1", "REQ-1", { title: "First projector draft" }),
    ];

    const { listReviewItems } = await import("./store");
    const [first, second] = await listReviewItems(WORKSPACE_ID);

    expect(first.triage.title).toBe("Retriaged projector issue");
    expect(second.triage.title).toBe("Leak near the lobby");
  });

  it("counts for the dashboard without loading finished tickets or the queue", async () => {
    tables.requests = [request("REQ-1"), request("REQ-2", { status: "approved" })];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1")];
    tables.tickets = [ticket("TRG-1"), ticket("TRG-2")];

    const { getDashboardData } = await import("./store");
    const data = await getDashboardData(WORKSPACE_ID);

    expect(data.counts.newRequests).toBe(1);
    expect(data.counts.openTickets).toBe(2);
    expect(data.featuredReview?.request.id).toBe("REQ-1");
    // Active tickets, the last week's finished ones, and a count of the rest.
    expect(tripsTo("tickets").map((trip) => trip.columns)).toEqual([
      "id, priority, department, assignee_user_id, due_at",
      "id, resolved_at, closed_at",
      "id",
    ]);
    expect(roundTrips).toHaveLength(7);
  });

  it("looks up whether a workspace is a demo at most once across a submitted request", async () => {
    const { createRequest, saveTriageResult } = await import("./store");
    const created = await createRequest(
      { description: "The projector in the board room will not turn on.", location: "Board Room", contactName: "", urgencyNote: "" },
      { id: REQUESTER_ID, email: "rina@example.com", displayName: "Rina", role: "requester", isDemo: false },
      WORKSPACE_ID,
    );
    tables.requests = [request(created.id)];
    await saveTriageResult(
      created.id,
      { source: "rules", title: "Projector issue", category: "IT", priority: "medium", department: "it", summary: "IT should review the projector.", priorityReasoning: "Affects normal work.", similarTicketIds: [] },
      WORKSPACE_ID,
    );

    // Four ids are allocated (request, two activity entries, triage result).
    expect(client.rpc).toHaveBeenCalledTimes(4);
    expect(tripsTo("workspaces").length).toBeLessThanOrEqual(1);
  });
});

describe("large workspaces", () => {
  it.each([1000, 400])("counts every active ticket when the API returns %i rows at a time", async (limit) => {
    apiRowLimit = limit;
    tables.tickets = Array.from({ length: 2345 }, (_, index) => ticket(`TRG-${index + 1}`, { priority: index % 5 === 0 ? "high" : "low" }));
    const { getDashboardData } = await import("./store");

    const data = await getDashboardData(WORKSPACE_ID);
    expect(data.counts.openTickets).toBe(2345);
    expect(data.counts.urgent).toBe(469);
    expect(data.priorityDistribution.reduce((sum, item) => sum + item.count, 0)).toBe(2345);
  });

  it("compares a request with a fixed number of recent tickets", async () => {
    tables.requests = [request("REQ-1")];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1")];
    tables.tickets = Array.from({ length: 800 }, (_, index) => ticket(`TRG-${index + 1}`));
    const storeSource = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
    const { getRequestBundle } = await import("./store");

    expect((await getRequestBundle("REQ-1", undefined, WORKSPACE_ID))?.similarTickets).toHaveLength(4);
    expect(storeSource).toContain("const SIMILARITY_CANDIDATE_LIMIT = 500;");
    expect(storeSource).toContain('.order("created_at", { ascending: false }).limit(SIMILARITY_CANDIDATE_LIMIT)');
  });

  it("counts a ticket on the day it was resolved, or closed if it never was", async () => {
    const now = new Date().toISOString();
    const old = "2020-01-01T00:00:00.000Z";
    tables.tickets = [
      ticket("TRG-1", { status: "resolved", resolved_at: now, closed_at: null }),
      ticket("TRG-2", { status: "closed", resolved_at: null, closed_at: now }),
      // Resolved long ago and only closed today.
      ticket("TRG-3", { status: "closed", resolved_at: old, closed_at: now }),
      ticket("TRG-4", { status: "closed", resolved_at: null, closed_at: old }),
    ];
    const { getDashboardData } = await import("./store");

    const data = await getDashboardData(WORKSPACE_ID);
    expect(data.resolutionTrend.map((day) => day.resolved)).toEqual([0, 0, 0, 0, 0, 0, 2]);
    expect(data.counts).toMatchObject({ openTickets: 0, resolved: 4 });
  });
});

describe("ticket list", () => {
  const base = { sort: "newest" as const, page: 1 };
  const FORMER_ADMIN_ID = "66666666-6666-4666-8666-666666666666";

  // A card that says 3 and opens a list of 5 is worse than no card.
  it("lists exactly the tickets each dashboard card counts", async () => {
    const recent = new Date().toISOString();
    const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    tables.tickets = [
      ticket("TRG-1", { priority: "critical", created_at: recent, due_at: soon, assignee_user_id: admin.id }),
      ticket("TRG-2", { priority: "high", created_at: old, due_at: old, status: "in-progress" }),
      ticket("TRG-3", { priority: "low", created_at: old, due_at: old, status: "new", assignee_user_id: OTHER_REQUESTER_ID }),
      // Held by someone who can no longer be assigned tickets.
      ticket("TRG-4", { priority: "medium", created_at: recent, due_at: null, assignee_user_id: FORMER_ADMIN_ID }),
      // Finished, so no card counts it, whatever else matches.
      ticket("TRG-5", { priority: "critical", created_at: old, due_at: old, status: "closed", assignee_user_id: admin.id }),
      ticket("TRG-6", { priority: "high", created_at: old, due_at: old, status: "resolved" }),
    ];
    const assigneeIds = [admin.id, OTHER_REQUESTER_ID];
    const { getDashboardData, listTickets } = await import("./store");

    const { counts } = await getDashboardData(WORKSPACE_ID, { userId: admin.id, assigneeIds: Promise.resolve(assigneeIds) });
    const listed = async (filter: object) => (await listTickets({ ...base, status: "active", ...filter }, WORKSPACE_ID)).total;

    expect(counts).toMatchObject({ openTickets: 4, urgent: 2, unassigned: 2, overdue: 2, assignedToViewer: 1, resolved: 2 });
    expect({
      openTickets: await listed({}),
      urgent: await listed({ priority: "urgent" }),
      unassigned: await listed({ assignee: { noneOf: assigneeIds } }),
      overdue: await listed({ overdue: true }),
      assignedToViewer: await listed({ assignee: { id: admin.id } }),
    }).toEqual({ openTickets: 4, urgent: 2, unassigned: 2, overdue: 2, assignedToViewer: 1 });
    expect(await listed({ aging: true })).toBe(2);
    // Finished tickets are never overdue, even when the list includes them.
    expect((await listTickets({ ...base, overdue: true }, WORKSPACE_ID)).total).toBe(2);
  });

  it("treats every ticket as unassigned when nobody can be assigned", async () => {
    tables.tickets = [ticket("TRG-1"), ticket("TRG-2", { assignee_user_id: FORMER_ADMIN_ID })];
    const { getDashboardData, listTickets } = await import("./store");

    expect((await getDashboardData(WORKSPACE_ID)).counts.unassigned).toBe(2);
    expect((await listTickets({ ...base, assignee: { noneOf: [] } }, WORKSPACE_ID)).total).toBe(2);
  });

  it("separates one status from the group that shares its name", async () => {
    tables.tickets = [ticket("TRG-1", { status: "resolved" }), ticket("TRG-2", { status: "closed" })];
    const { listTickets } = await import("./store");

    expect((await listTickets({ ...base, status: "resolved" }, WORKSPACE_ID)).total).toBe(2);
    expect((await listTickets({ ...base, status: "resolved-only" }, WORKSPACE_ID)).items.map((item) => item.id)).toEqual(["TRG-1"]);
  });

  it("reads one page in one query, limited to the requester, and recovers from a page past the end", async () => {
    tables.tickets = [...Array.from({ length: 25 }, (_, index) => ticket(`TRG-${index + 1}`)), ticket("TRG-99", { requester_user_id: OTHER_REQUESTER_ID })];
    const { listTickets } = await import("./store");

    const second = await listTickets({ ...base, page: 2, requesterUserId: REQUESTER_ID }, WORKSPACE_ID);
    expect([second.items.length, second.total, second.page]).toEqual([10, 25, 2]);
    expect(roundTrips).toHaveLength(1);
    expect(roundTrips[0]).toMatchObject({ range: [10, 19], filters: { workspace_id: WORKSPACE_ID, requester_user_id: REQUESTER_ID } });

    expect(await listTickets({ ...base, page: 50 }, WORKSPACE_ID)).toMatchObject({ page: 1, total: 26 });
  });

  it.each([
    ["newest", ["created_at:desc", "id:desc"]],
    ["oldest", ["created_at:asc", "id:desc"]],
    ["updated", ["updated_at:desc", "id:desc"]],
    ["priority", ["priority_rank:desc", "created_at:asc", "id:desc"]],
    ["due", ["due_at:asc:nulls-last", "id:desc"]],
  ] as const)("sorts by %s in the database", async (sort, order) => {
    const { listTickets } = await import("./store");
    await listTickets({ ...base, sort }, WORKSPACE_ID);
    expect(roundTrips[0].order).toEqual(order);
  });

  it("keeps a search and the unassigned filter as separate conditions", async () => {
    const { listTickets } = await import("./store");
    await listTickets({ ...base, term: "projector", assignee: { noneOf: [admin.id] } }, WORKSPACE_ID);

    expect(roundTrips[0].or).toEqual([
      `assignee_user_id.is.null,assignee_user_id.not.in.(${admin.id})`,
      'id.ilike."%projector%",title.ilike."%projector%",description.ilike."%projector%",location.ilike."%projector%"',
    ]);
  });

  // Assignee ids go into a database filter, so nothing from the URL may reach it unchecked.
  it("accepts only known filter values from the URL", () => {
    const pageSource = readFileSync(new URL("../app/tickets/page.tsx", import.meta.url), "utf8");
    expect(pageSource).toContain('isAdmin ? oneOf(params.assignee, ["all", "me", "unassigned", ...Object.keys(assigneeNames)], "all") : "all"');
    expect(pageSource).toContain("globalSearchQuerySchema.safeParse(query)");
    expect(pageSource).toContain("requesterUserId: isAdmin ? undefined : userId,");
    for (const name of ["filter", "priority", "dept", "sort", "age"]) expect(pageSource).toContain(`oneOf(params.${name},`);
  });
});

describe("deleting a department", () => {
  const input = { workspaceId: WORKSPACE_ID, id: "labs" };

  it("explains when tickets or triage results still use it", async () => {
    failingDeletes.departments = { code: "23503", message: 'update or delete on table "departments" violates foreign key constraint' };
    const { deleteWorkspaceDepartment } = await import("./store");
    const { PublicError } = await import("./errors");

    const error = await deleteWorkspaceDepartment(input, "admin").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PublicError);
    expect((error as Error).message).toBe("This department can't be deleted because existing tickets or triage results use it.");
  });

  it("does not show any other database error to the admin", async () => {
    failingDeletes.departments = { code: "57014", message: "canceling statement due to statement timeout" };
    const { deleteWorkspaceDepartment } = await import("./store");
    const { PublicError } = await import("./errors");

    expect(await deleteWorkspaceDepartment(input, "admin").catch((caught: unknown) => caught)).not.toBeInstanceOf(PublicError);
  });
});

describe("what a requester can read on a ticket", () => {
  beforeEach(() => {
    tables.tickets = [
      ticket("TRG-1"),
      ticket("TRG-2", { requester_user_id: OTHER_REQUESTER_ID, title: "Projector issue in the HR office" }),
    ];
    tables.ticket_notes = [{ id: "NOTE-1", workspace_id: WORKSPACE_ID, ticket_id: "TRG-1", actor: "Ana Reyes", body: "Vendor is unreliable, do not promise a date.", created_at: "2026-06-01T10:00:00.000Z" }];
  });

  it("matches similar tickets against the requester's own tickets only", async () => {
    const { getTicketDetail } = await import("./store");
    const detail = await getTicketDetail("TRG-1", REQUESTER_ID, WORKSPACE_ID);

    expect(detail?.similarTickets).toEqual([]);
    expect(tripsTo("tickets").every((trip) => trip.filters.requester_user_id === REQUESTER_ID)).toBe(true);
  });

  it("still shows an admin every similar ticket in the workspace", async () => {
    const { getTicketDetail } = await import("./store");
    const detail = await getTicketDetail("TRG-1", undefined, WORKSPACE_ID);

    expect(detail?.similarTickets.map((similar) => similar.id)).toEqual(["TRG-2"]);
  });

  it("never loads internal notes for a requester", async () => {
    const { getTicketDetail } = await import("./store");

    const asRequester = await getTicketDetail("TRG-1", REQUESTER_ID, WORKSPACE_ID);
    expect(asRequester?.notes).toEqual([]);
    expect(tripsTo("ticket_notes")).toHaveLength(0);

    const asAdmin = await getTicketDetail("TRG-1", undefined, WORKSPACE_ID);
    expect(asAdmin?.notes.map((note) => note.body)).toEqual(["Vendor is unreliable, do not promise a date."]);
  });

  // The activity feed is on the requester's ticket page. The note is not.
  it("keeps an internal note's text out of the activity feed", async () => {
    const { updateTicket, INTERNAL_NOTE_ACTIVITY_TEXT } = await import("./store");
    const secret = "Requester has called three times, escalate quietly.";

    await updateTicket({ ...ticketUpdate, note: secret }, WORKSPACE_ID, admin.name, admin.id);

    const [noteInsert] = tripsTo("ticket_notes", "insert");
    const [activityInsert] = tripsTo("ticket_activity", "insert");
    expect((noteInsert.payload as Row).body).toBe(secret);
    expect((activityInsert.payload as Row).details).toBe(INTERNAL_NOTE_ACTIVITY_TEXT);
    expect(JSON.stringify(activityInsert.payload)).not.toContain(secret);
  });
});

// Files belong to the request. Approval used to hide them, because the ticket page
// never asked for them.
describe("attachments on a ticket", () => {
  function attachment(id: string, requestId: string, fileName: string): Row {
    return {
      id,
      workspace_id: WORKSPACE_ID,
      request_id: requestId,
      file_name: fileName,
      storage_path: `${WORKSPACE_ID}/requests/${requestId}/${id}-${fileName}`,
      public_url: null,
      content_type: "image/png",
      size_bytes: 2048,
      created_at: "2026-06-01T08:00:30.000Z",
    };
  }

  beforeEach(() => {
    tables.request_attachments = [attachment("ATT-1", "REQ-1", "projector.png"), attachment("ATT-2", "REQ-2", "leak.png")];
  });

  it("shows the files submitted with the ticket's request, and no other request's", async () => {
    tables.tickets = [ticket("TRG-1", { request_id: "REQ-1" })];
    const { getTicketDetail } = await import("./store");

    const asAdmin = await getTicketDetail("TRG-1", undefined, WORKSPACE_ID);
    expect(asAdmin?.attachments.map((file) => file.fileName)).toEqual(["projector.png"]);

    const asRequester = await getTicketDetail("TRG-1", REQUESTER_ID, WORKSPACE_ID);
    expect(asRequester?.attachments.map((file) => file.fileName)).toEqual(["projector.png"]);

    expect(tripsTo("request_attachments").every((trip) => trip.filters.workspace_id === WORKSPACE_ID && trip.filters.request_id === "REQ-1")).toBe(true);
  });

  it("does not query attachments for a ticket with no source request", async () => {
    tables.tickets = [ticket("TRG-1")];
    const { getTicketDetail } = await import("./store");

    const detail = await getTicketDetail("TRG-1", undefined, WORKSPACE_ID);
    expect(detail?.attachments).toEqual([]);
    expect(tripsTo("request_attachments")).toHaveLength(0);
  });

  it("links each file on the ticket page through the guarded download route", () => {
    const pageSource = readFileSync(new URL("../app/tickets/[id]/page.tsx", import.meta.url), "utf8");

    expect(pageSource).toContain("{attachments.length > 0 ? (");
    expect(pageSource).toContain("<a key={attachment.id} href={href(`/attachments/${attachment.id}`)} className=\"chip\">");
  });
});

describe("review decisions on a request that is already decided", () => {
  const approval = { requestId: "REQ-1", triageId: "TRI-1", title: "Projector issue at Board Room", priority: "medium" as const, department: "it", summary: "IT should review the board room projector." };

  beforeEach(() => {
    tables.ai_triage_results = [triage("TRI-1", "REQ-1")];
  });

  it("does not reject a request that was already approved", async () => {
    tables.requests = [request("REQ-1", { status: "approved" })];
    const { rejectRequest } = await import("./store");

    await expect(rejectRequest({ requestId: "REQ-1", triageId: "TRI-1", note: "Not an operations issue." }, WORKSPACE_ID, admin)).rejects.toThrow("already reviewed");
    expect(tripsTo("requests", "update")[0].inFilters?.status).toEqual(["needs-review", "needs-info"]);
    expect(tripsTo("ticket_activity", "insert")).toHaveLength(0);
    expect(tripsTo("notifications", "insert")).toHaveLength(0);
  });

  it("does not mark an already approved request as a duplicate", async () => {
    tables.requests = [request("REQ-1", { status: "approved" })];
    tables.tickets = [ticket("TRG-9")];
    const { markDuplicate } = await import("./store");

    await expect(markDuplicate({ requestId: "REQ-1", triageId: "TRI-1", duplicateOfTicketId: "TRG-9" }, WORKSPACE_ID, admin)).rejects.toThrow("already reviewed");
    expect(tripsTo("ticket_activity", "insert")).toHaveLength(0);
  });

  it.each(["rejected", "duplicate"])("does not turn a %s request into a ticket", async (status) => {
    tables.requests = [request("REQ-1", { status })];
    const { approveRequest } = await import("./store");

    await expect(approveRequest(approval, WORKSPACE_ID, admin)).rejects.toThrow("already reviewed");
    expect(tripsTo("requests", "update")).toHaveLength(0);
    expect(tripsTo("tickets", "insert")).toHaveLength(0);
  });

  // An admin does not have to wait for an answer that may never come.
  it("can decide a request that is waiting on the requester", async () => {
    tables.requests = [request("REQ-1", { status: "needs-info" })];
    tables.tickets = [ticket("TRG-9")];
    const { markDuplicate, rejectRequest } = await import("./store");

    await rejectRequest({ requestId: "REQ-1", triageId: "TRI-1", note: "No reply." }, WORKSPACE_ID, admin);
    await markDuplicate({ requestId: "REQ-1", triageId: "TRI-1", duplicateOfTicketId: "TRG-9" }, WORKSPACE_ID, admin);
    expect(tripsTo("requests", "update")).toHaveLength(2);
  });

  it("approves only while the request is still undecided", async () => {
    tables.requests = [request("REQ-1")];
    const { approveRequest } = await import("./store");

    const created = await approveRequest(approval, WORKSPACE_ID, admin);

    expect(created.requestId).toBe("REQ-1");
    expect(tripsTo("requests", "update")[0].inFilters?.status).toEqual(["needs-review", "needs-info"]);
    expect(tripsTo("tickets", "insert")).toHaveLength(1);
  });

  it("still rejects a request that is waiting for review", async () => {
    tables.requests = [request("REQ-1")];
    const { rejectRequest } = await import("./store");

    await rejectRequest({ requestId: "REQ-1", triageId: "TRI-1", note: "Not an operations issue." }, WORKSPACE_ID, admin);

    expect(tripsTo("ticket_activity", "insert")).toHaveLength(1);
    // One write, so a request can never be rejected without its reason.
    expect(tripsTo("requests", "update")).toHaveLength(1);
    expect(tripsTo("requests", "update")[0].payload).toMatchObject({ status: "rejected", decision_note: "Not an operations issue." });
  });

  it("shows the requester the reason, scoped to their own request", async () => {
    tables.requests = [request("REQ-1", { status: "rejected", decision_note: "Not an operations issue." })];
    const { getRequestBundle } = await import("./store");

    expect((await getRequestBundle("REQ-1", REQUESTER_ID, WORKSPACE_ID))?.request.decisionNote).toBe("Not an operations issue.");
    expect(await getRequestBundle("REQ-1", OTHER_REQUESTER_ID, WORKSPACE_ID)).toBeUndefined();
  });

  it("does not link a duplicate to a ticket outside the workspace", async () => {
    tables.requests = [request("REQ-1")];
    tables.tickets = [ticket("TRG-9", { workspace_id: "99999999-9999-4999-8999-999999999999" })];
    const { markDuplicate } = await import("./store");

    await expect(markDuplicate({ requestId: "REQ-1", triageId: "TRI-1", duplicateOfTicketId: "TRG-9" }, WORKSPACE_ID, admin)).rejects.toThrow("not found in this workspace");
    expect(tripsTo("requests", "update")).toHaveLength(0);
  });
});

describe("request conversation", () => {
  const requester = { id: REQUESTER_ID, name: "Rina", isStaff: false };
  const staff = { ...admin, isStaff: true };
  const message = { requestId: "REQ-1", body: "Which floor is the printer on?", askForInfo: false };
  const outcome = (previous: string, next: string) => [{ previous_status: previous, next_status: next, owner_user_id: REQUESTER_ID }];
  const notified = () => tripsTo("notifications", "insert").flatMap((trip) => trip.payload as Row[]);

  beforeEach(() => {
    tables.workspace_members = [
      { workspace_id: WORKSPACE_ID, user_id: admin.id, role: "admin" },
      { workspace_id: WORKSPACE_ID, user_id: OTHER_REQUESTER_ID, role: "owner" },
    ];
  });

  it("tells the requester about a question without repeating it", async () => {
    postedMessage = outcome("needs-review", "needs-info");
    const { postRequestMessage } = await import("./store");

    await postRequestMessage({ ...message, askForInfo: true }, WORKSPACE_ID, staff);

    expect(notified()).toEqual([expect.objectContaining({ user_id: REQUESTER_ID, type: "request_info_requested", link: "/requests/REQ-1" })]);
    const [activity] = tripsTo("ticket_activity", "insert");
    expect((activity.payload as Row).action).toBe("More information requested");
    expect(JSON.stringify([notified(), activity.payload])).not.toContain(message.body);
  });

  it("never lets a requester ask for info, whatever the form sends", async () => {
    postedMessage = outcome("needs-info", "needs-review");
    const { postRequestMessage } = await import("./store");

    await postRequestMessage({ ...message, askForInfo: true }, WORKSPACE_ID, requester);

    expect(client.rpc).toHaveBeenCalledWith("post_request_message", expect.objectContaining({
      target_workspace_id: WORKSPACE_ID,
      target_author_id: REQUESTER_ID,
      target_from_staff: false,
      target_ask_for_info: false,
    }));
  });

  it("notifies every admin of a reply, or only the assignee once there is one", async () => {
    postedMessage = outcome("needs-info", "needs-review");
    const { postRequestMessage } = await import("./store");

    await postRequestMessage(message, WORKSPACE_ID, requester);
    expect(notified().map((row) => [row.user_id, row.link])).toEqual([[admin.id, "/review/REQ-1"], [OTHER_REQUESTER_ID, "/review/REQ-1"]]);

    roundTrips.length = 0;
    tables.tickets = [ticket("TRG-1", { request_id: "REQ-1", assignee_user_id: admin.id })];
    await postRequestMessage(message, WORKSPACE_ID, requester);
    expect(notified().map((row) => [row.user_id, row.link])).toEqual([[admin.id, "/tickets/TRG-1"]]);

    // Someone who can no longer open the ticket must not be the only one told.
    roundTrips.length = 0;
    tables.tickets = [ticket("TRG-1", { request_id: "REQ-1", assignee_user_id: "55555555-5555-4555-8555-555555555555" })];
    await postRequestMessage(message, WORKSPACE_ID, requester);
    expect(notified()).toHaveLength(2);
  });

  it("reports a refused message and writes nothing else", async () => {
    const { postRequestMessage } = await import("./store");

    await expect(postRequestMessage(message, WORKSPACE_ID, requester)).rejects.toThrow("Request not found.");
    await expect(postRequestMessage({ ...message, askForInfo: true }, WORKSPACE_ID, staff)).rejects.toThrow("already reviewed");
    expect(tripsTo("ticket_activity", "insert")).toHaveLength(0);
    expect(notified()).toHaveLength(0);
  });

  // Reporting this as a failure would make the author send the message twice.
  it("does not report a saved message as failed when a follow-up step fails", async () => {
    postedMessage = outcome("needs-review", "needs-info");
    failingInserts.add("ticket_activity");
    const { postRequestMessage } = await import("./store");

    await expect(postRequestMessage({ ...message, askForInfo: true }, WORKSPACE_ID, staff)).resolves.toBeUndefined();
  });

  it("loads the thread oldest first on the request and its ticket", async () => {
    tables.requests = [request("REQ-1", { status: "approved" })];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1")];
    tables.tickets = [ticket("TRG-1", { request_id: "REQ-1" })];
    // Newest first, the order the query asks for.
    tables.request_messages = [
      { id: "m2", workspace_id: WORKSPACE_ID, request_id: "REQ-1", author_name: "Rina", from_staff: false, body: "Second floor.", created_at: "2026-06-01T09:10:00.000Z" },
      { id: "m1", workspace_id: WORKSPACE_ID, request_id: "REQ-1", author_name: "Ana Reyes", from_staff: true, body: "Which floor?", created_at: "2026-06-01T09:00:00.000Z" },
    ];
    const { getRequestBundle, getTicketDetail } = await import("./store");

    const bundle = await getRequestBundle("REQ-1", REQUESTER_ID, WORKSPACE_ID);
    const detail = await getTicketDetail("TRG-1", REQUESTER_ID, WORKSPACE_ID);
    for (const thread of [bundle?.messages, detail?.messages]) {
      expect(thread?.map((item) => [item.body, item.fromStaff])).toEqual([["Which floor?", true], ["Second floor.", false]]);
    }

    roundTrips.length = 0;
    expect(await getRequestBundle("REQ-1", OTHER_REQUESTER_ID, WORKSPACE_ID)).toBeUndefined();
    expect(await getTicketDetail("TRG-1", OTHER_REQUESTER_ID, WORKSPACE_ID)).toBeUndefined();
    expect(tripsTo("request_messages")).toHaveLength(0);
  });
});

describe("hazards in replies", () => {
  const requester = { id: REQUESTER_ID, name: "Rina", isStaff: false };
  const staff = { ...admin, isStaff: true };
  const hazard = { requestId: "REQ-1", body: "It is sparking now!", askForInfo: false };
  const outcome = (status: string) => [{ previous_status: status, next_status: status, owner_user_id: REQUESTER_ID }];
  const notified = () => tripsTo("notifications", "insert").flatMap((trip) => trip.payload as Row[]);

  beforeEach(() => {
    postedMessage = outcome("needs-review");
    tables.ai_triage_results = [triage("TRI-1", "REQ-1", { priority: "medium" })];
    tables.workspace_members = [
      { workspace_id: WORKSPACE_ID, user_id: admin.id, role: "admin" },
      { workspace_id: WORKSPACE_ID, user_id: OTHER_REQUESTER_ID, role: "owner" },
    ];
  });

  it("raises an undecided request to high as a new result, and keeps the earlier reasoning", async () => {
    const { postRequestMessage } = await import("./store");
    await postRequestMessage(hazard, WORKSPACE_ID, requester);

    const [raised] = tripsTo("ai_triage_results", "insert").map((trip) => trip.payload as Row);
    expect(raised).toMatchObject({ workspace_id: WORKSPACE_ID, request_id: "REQ-1", priority: "high", source: "rules" });
    expect(raised.id).not.toBe("TRI-1");
    expect(raised.priority_reasoning).toContain("raised from medium to high");
    expect(raised.priority_reasoning).toContain("Affects normal work");
    expect(tripsTo("ai_triage_results", "update")).toHaveLength(0);
    expect(notified().map((row) => row.type)).toEqual(["request_hazard", "request_hazard"]);
    expect(JSON.stringify([raised, notified(), tripsTo("ticket_activity", "insert")])).not.toContain(hazard.body);
  });

  it.each(["high", "critical"])("leaves a %s priority alone but still alerts admins", async (priority) => {
    tables.ai_triage_results = [triage("TRI-1", "REQ-1", { priority })];
    const { postRequestMessage } = await import("./store");
    await postRequestMessage(hazard, WORKSPACE_ID, requester);

    expect(tripsTo("ai_triage_results", "insert")).toHaveLength(0);
    expect(notified()).toHaveLength(2);
  });

  it("never changes a ticket's priority, and alerts every admin, not only the assignee", async () => {
    postedMessage = outcome("approved");
    tables.tickets = [ticket("TRG-1", { request_id: "REQ-1", assignee_user_id: admin.id, priority: "low" })];
    const { postRequestMessage } = await import("./store");
    await postRequestMessage(hazard, WORKSPACE_ID, requester);

    expect(tripsTo("ai_triage_results", "insert")).toHaveLength(0);
    expect(tripsTo("tickets", "update")).toHaveLength(0);
    expect(notified().map((row) => [row.user_id, row.title])).toEqual([
      [admin.id, "Possible safety hazard on TRG-1"],
      [OTHER_REQUESTER_ID, "Possible safety hazard on TRG-1"],
    ]);
  });

  it("ignores hazard words in an admin's question and ordinary replies", async () => {
    const { postRequestMessage } = await import("./store");
    await postRequestMessage({ ...hazard, body: "Is it leaking?" }, WORKSPACE_ID, staff);
    await postRequestMessage({ ...hazard, body: "It is on the second floor." }, WORKSPACE_ID, requester);

    expect(tripsTo("ai_triage_results", "insert")).toHaveLength(0);
    expect(notified().every((row) => row.type === "request_message")).toBe(true);
  });

  it("raises the priority even if the activity log fails, and alerts admins even if the raise fails", async () => {
    const { postRequestMessage } = await import("./store");

    failingInserts.add("ticket_activity");
    await postRequestMessage(hazard, WORKSPACE_ID, requester);
    expect(tripsTo("ai_triage_results", "insert")).toHaveLength(1);
    expect(notified()).toHaveLength(2);

    roundTrips.length = 0;
    failingInserts = new Set(["ai_triage_results"]);
    await postRequestMessage(hazard, WORKSPACE_ID, requester);
    expect(notified().map((row) => row.type)).toEqual(["request_hazard", "request_hazard"]);
  });

  it("refuses every decision made from a page that is missing the raise", async () => {
    tables.requests = [request("REQ-1")];
    tables.tickets = [ticket("TRG-9")];
    tables.ai_triage_results = [triage("TRI-2", "REQ-1", { priority: "high" }), triage("TRI-1", "REQ-1", { priority: "medium" })];
    const { approveRequest, markDuplicate, rejectRequest } = await import("./store");
    const stale = { requestId: "REQ-1", triageId: "TRI-1" };

    await expect(approveRequest({ ...stale, title: "Projector", priority: "medium", department: "it", summary: "Check the projector." }, WORKSPACE_ID, admin)).rejects.toThrow("New safety information");
    await expect(rejectRequest({ ...stale, note: "No." }, WORKSPACE_ID, admin)).rejects.toThrow("New safety information");
    await expect(markDuplicate({ ...stale, duplicateOfTicketId: "TRG-9" }, WORKSPACE_ID, admin)).rejects.toThrow("New safety information");
    expect(roundTrips.filter((trip) => trip.op !== "select")).toHaveLength(0);

    await rejectRequest({ requestId: "REQ-1", triageId: "TRI-2", note: "No." }, WORKSPACE_ID, admin);
    expect(tripsTo("requests", "update")).toHaveLength(1);
  });
});

describe("similar tickets", () => {
  async function similarTo(description: string, location = "") {
    tables.requests = [request("REQ-1", { description, location })];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1")];
    const { getRequestBundle } = await import("./store");
    return (await getRequestBundle("REQ-1", undefined, WORKSPACE_ID))?.similarTickets ?? [];
  }

  it("does not match on the department or common words alone", async () => {
    tables.tickets = [
      ticket("TRG-1", { title: "Password reset fails", description: "Email login returns an error for the team.", location: "HR" }),
      ticket("TRG-2", { title: "Please help with the room", description: "There is a problem and we need this fixed.", location: "Building A" }),
    ];

    expect(await similarTo("Please help, there is a problem with the projector and we need this in the room.", "Building B")).toEqual([]);
  });

  it("needs two shared words, matches simple word forms, and says which words matched", async () => {
    tables.tickets = [
      ticket("TRG-1", { title: "Pipe leaks", description: "Water under the sink.", location: "Kitchen", department: "maintenance" }),
      ticket("TRG-2", { title: "Kitchen light", description: "The bulb is out.", location: "Hall" }),
      // Whole words only: "pipeline" and "kitchenette" are different words.
      ticket("TRG-3", { title: "Data pipeline", description: "Kitchenette booking fails.", location: "Online" }),
    ];

    const matches = await similarTo("The kitchen pipe is leaking.");
    expect(matches.map((match) => [match.id, match.reason])).toEqual([["TRG-1", "Both mention: kitchen, pipe, leaking"]]);
  });

  it("ranks by shared words and uses the department only to break a tie", async () => {
    const text = { description: "Kitchen pipe is leaking.", location: "" };
    tables.tickets = [
      ticket("TRG-1", { title: "Kitchen pipe", ...text, description: "Old.", department: "maintenance" }),
      ticket("TRG-2", { title: "Kitchen pipe", ...text, description: "Old.", department: "it" }),
      ticket("TRG-3", { title: "Kitchen pipe leak", ...text, department: "maintenance" }),
    ];

    expect((await similarTo("The kitchen pipe is leaking.")).map((match) => match.id)).toEqual(["TRG-3", "TRG-2", "TRG-1"]);
  });
});

describe("reusing a triage draft", () => {
  const input = { description: "The projector in the board room will not turn on.", location: "Board Room", contactName: "", urgencyNote: "" };

  it("reuses only the requester's own AI draft", async () => {
    tables.requests = [request("REQ-1")];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1", { source: "groq", similar_ticket_ids: ["TRG-9"] })];
    const { findReusableTriageDraft } = await import("./store");

    expect(await findReusableTriageDraft(input, REQUESTER_ID, WORKSPACE_ID)).toMatchObject({ source: "groq", similarTicketIds: [] });
    expect(await findReusableTriageDraft(input, OTHER_REQUESTER_ID, WORKSPACE_ID)).toBeUndefined();
  });

  it("goes back to the AI after a keyword draft", async () => {
    tables.requests = [request("REQ-1")];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1", { source: "rules" })];
    const { findReusableTriageDraft } = await import("./store");

    expect(await findReusableTriageDraft(input, REQUESTER_ID, WORKSPACE_ID)).toBeUndefined();
  });
});

describe("duplicate follow-up", () => {
  const duplicate = (id: string, requesterUserId: string | null) =>
    request(id, { status: "duplicate", duplicate_of_ticket_id: "TRG-1", requester_user_id: requesterUserId });

  it("shows a requester only the original ticket's id and status", async () => {
    tables.requests = [duplicate("REQ-2", OTHER_REQUESTER_ID)];
    tables.ai_triage_results = [triage("TRI-2", "REQ-2")];
    tables.tickets = [ticket("TRG-1", { title: "Private title", status: "in-progress" })];
    const { getRequestBundle } = await import("./store");

    const asRequester = await getRequestBundle("REQ-2", OTHER_REQUESTER_ID, WORKSPACE_ID);
    expect(asRequester?.ticket).toEqual({ id: "TRG-1", status: "in-progress", canOpen: false });
    expect(tripsTo("tickets").some((trip) => trip.columns === "id, status, requester_user_id" && trip.filters.workspace_id === WORKSPACE_ID)).toBe(true);

    expect((await getRequestBundle("REQ-2", undefined, WORKSPACE_ID))?.ticket?.canOpen).toBe(true);
  });

  it("tells each linked requester once when the status changes, without ticket details", async () => {
    tables.tickets = [ticket("TRG-1", { title: "Private title" })];
    // The ticket's own requester, one other person twice, and a deleted account.
    tables.requests = [duplicate("REQ-2", REQUESTER_ID), duplicate("REQ-3", OTHER_REQUESTER_ID), duplicate("REQ-4", OTHER_REQUESTER_ID), duplicate("REQ-5", null)];
    const { updateTicket } = await import("./store");

    await updateTicket({ ...ticketUpdate, status: "resolved", resolutionNotes: "Private fix" }, WORKSPACE_ID, admin.name, admin.id);

    const rows = tripsTo("notifications", "insert").flatMap((trip) => trip.payload as Row[]).filter((row) => row.type === "duplicate_status_changed");
    expect(rows.map((row) => [row.user_id, row.link])).toEqual([[OTHER_REQUESTER_ID, "/requests/REQ-3"]]);
    expect(JSON.stringify(rows)).not.toMatch(/Private|TRG-1/);
  });

  it("lists linked requests for admins and never loads them for a requester", async () => {
    tables.tickets = [ticket("TRG-1")];
    tables.requests = [duplicate("REQ-2", OTHER_REQUESTER_ID)];
    const { getTicketDetail } = await import("./store");

    expect((await getTicketDetail("TRG-1", undefined, WORKSPACE_ID))?.linkedRequests.map((linked) => linked.id)).toEqual(["REQ-2"]);

    roundTrips.length = 0;
    expect((await getTicketDetail("TRG-1", REQUESTER_ID, WORKSPACE_ID))?.linkedRequests).toEqual([]);
    expect(tripsTo("requests")).toHaveLength(0);
  });
});

describe("request list", () => {
  it("limits a requester to their own requests and filters in the database", async () => {
    tables.requests = [request("REQ-1"), request("REQ-2", { requester_user_id: OTHER_REQUESTER_ID })];
    const { listRequests } = await import("./store");

    const mine = await listRequests({ page: 1, status: "needs-review", requesterUserId: REQUESTER_ID }, WORKSPACE_ID);
    expect(mine.items.map((item) => item.id)).toEqual(["REQ-1"]);
    expect(tripsTo("requests")[0].filters).toEqual({ workspace_id: WORKSPACE_ID, requester_user_id: REQUESTER_ID, status: "needs-review" });

    expect((await listRequests({ page: 1 }, WORKSPACE_ID)).items).toHaveLength(2);
  });

  it("reads one page in a fixed number of queries, however many rows it has", async () => {
    const { listRequests, REQUESTS_PER_PAGE } = await import("./store");
    const counts: number[] = [];

    for (const size of [2, REQUESTS_PER_PAGE + 3]) {
      roundTrips.length = 0;
      tables.requests = Array.from({ length: size }, (_, index) =>
        request(`REQ-${index + 1}`, index % 2 ? { status: "duplicate", duplicate_of_ticket_id: "TRG-1" } : { status: "approved" }));
      tables.tickets = [ticket("TRG-1")];
      const result = await listRequests({ page: 1 }, WORKSPACE_ID);
      expect(result.total).toBe(size);
      expect(result.items).toHaveLength(Math.min(size, REQUESTS_PER_PAGE));
      counts.push(roundTrips.length);
    }

    expect(counts).toEqual([4, 4]);
    expect(tripsTo("requests")[0].range).toEqual([0, 9]);
  });

  it("returns to the first page when the one asked for is past the end", async () => {
    tables.requests = [request("REQ-1")];
    const { listRequests } = await import("./store");

    expect(await listRequests({ page: 50 }, WORKSPACE_ID)).toMatchObject({ page: 1, total: 1 });
  });

  it("shows each request's ticket, and no title for one with no triage", async () => {
    tables.requests = [
      request("REQ-1", { status: "approved" }),
      request("REQ-2", { status: "duplicate", duplicate_of_ticket_id: "TRG-9" }),
      request("REQ-3", { status: "rejected" }),
    ];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1"), triage("TRI-2", "REQ-2")];
    tables.tickets = [ticket("TRG-1", { request_id: "REQ-1" }), ticket("TRG-9", { request_id: "REQ-8", status: "resolved" })];
    const { listRequests } = await import("./store");

    const { items } = await listRequests({ page: 1 }, WORKSPACE_ID);
    expect(items.map((item) => item.ticket)).toEqual([{ id: "TRG-1", status: "open" }, { id: "TRG-9", status: "resolved" }, undefined]);
    expect(items.map((item) => Boolean(item.title))).toEqual([true, true, false]);
  });
});

describe("due dates on tickets", () => {
  it("sets one at approval from the priority the admin chose", async () => {
    tables.requests = [request("REQ-1")];
    tables.ai_triage_results = [triage("TRI-1", "REQ-1", { priority: "low" })];
    const { approveRequest } = await import("./store");
    await approveRequest({ requestId: "REQ-1", triageId: "TRI-1", title: "Projector", priority: "critical", department: "it", summary: "Check the projector." }, WORKSPACE_ID, admin);

    const created = tripsTo("tickets", "insert")[0].payload as Row;
    expect(new Date(String(created.due_at)).getTime() - new Date(String(created.created_at)).getTime()).toBe(4 * 60 * 60 * 1000);
  });

  it("writes it only when it changes, and keeps it out of the requester's activity", async () => {
    tables.tickets = [ticket("TRG-1", { due_at: "2026-06-04T09:00:00+00:00" })];
    const { updateTicket } = await import("./store");

    await updateTicket({ ...ticketUpdate, status: "in-progress" }, WORKSPACE_ID, admin.name, admin.id);
    expect(tripsTo("tickets", "update")[0].payload).not.toHaveProperty("due_at");

    roundTrips.length = 0;
    await updateTicket({ ...ticketUpdate, priority: "low" }, WORKSPACE_ID, admin.name, admin.id);
    expect((tripsTo("tickets", "update")[0].payload as Row).due_at).toBe("2026-06-08T09:00:00.000Z");
    expect(JSON.stringify(tripsTo("ticket_activity", "insert"))).not.toMatch(/due/i);
  });

  it("shows them, and offers their filter and sort, to admins only", () => {
    const list = readFileSync(new URL("../app/tickets/page.tsx", import.meta.url), "utf8");
    const detail = readFileSync(new URL("../app/tickets/[id]/page.tsx", import.meta.url), "utf8");
    for (const page of [list, detail]) expect(page).toContain("{isAdmin ? <TicketDue ticket={ticket} /> : null}");
    expect(list).toContain('isAdmin ? ["all", "overdue", "aging"] : ["all", "aging"]');
    expect(list).toContain('isAdmin ? ticketSorts : ticketSorts.filter((sort) => sort !== "due")');
  });
});

describe("competing ticket saves", () => {
  const newer = "2026-06-01T09:30:00.000Z";

  function expectNothingWritten() {
    for (const table of ["ticket_notes", "ticket_activity", "notifications"]) {
      expect(tripsTo(table, "insert")).toHaveLength(0);
    }
  }

  it("refuses a save from a page opened before the latest change", async () => {
    tables.tickets = [ticket("TRG-1", { status: "resolved", updated_at: newer })];
    const { updateTicket } = await import("./store");

    await expect(updateTicket({ ...ticketUpdate, note: "Called the vendor." }, WORKSPACE_ID, admin.name, admin.id)).rejects.toThrow("changed since you opened it");
    expect(tripsTo("tickets", "update")).toHaveLength(0);
    expectNothingWritten();
  });

  // Both saves pass the read check here. Only the filter on the write can stop the second.
  it("refuses a save that loses the race after the version check", async () => {
    tables.tickets = [ticket("TRG-1")];
    beforeUpdate = (table) => {
      if (table === "tickets") tables.tickets = [ticket("TRG-1", { updated_at: newer })];
    };
    const { updateTicket } = await import("./store");

    await expect(updateTicket({ ...ticketUpdate, note: "Called the vendor." }, WORKSPACE_ID, admin.name, admin.id)).rejects.toThrow("changed since you opened it");
    expect(tripsTo("tickets", "update")).toHaveLength(1);
    expectNothingWritten();
  });

  it("still logs and announces a saved change when its note fails, and says so", async () => {
    tables.tickets = [ticket("TRG-1")];
    failingInserts.add("ticket_notes");
    const { updateTicket } = await import("./store");

    await expect(updateTicket({ ...ticketUpdate, status: "resolved", note: "Called the vendor." }, WORKSPACE_ID, admin.name, admin.id)).rejects.toThrow("your internal note was not");
    expect((tripsTo("ticket_activity", "insert")[0].payload as Row).details).toBe("Status changed from open to resolved.");
    expect(tripsTo("notifications", "insert")).toHaveLength(1);
  });
});

describe("a submission that fails partway", () => {
  const requester = { id: REQUESTER_ID, email: "rina@example.com", displayName: "Rina", role: "requester" as const, isDemo: false };
  const submission = { description: "The projector in the board room will not turn on.", location: "Board Room", contactName: "", urgencyNote: "" };

  it("does not notify admins until the request is announced", async () => {
    tables.workspace_members = [{ workspace_id: WORKSPACE_ID, user_id: admin.id, role: "admin" }];
    const { announceRequest, createRequest } = await import("./store");

    const created = await createRequest(submission, requester, WORKSPACE_ID);
    expect(tripsTo("notifications", "insert")).toHaveLength(0);

    await announceRequest(created, requester);
    expect(tripsTo("notifications", "insert")).toHaveLength(1);
  });

  it("removes the request when its first activity entry fails", async () => {
    failingInserts.add("ticket_activity");
    const { createRequest } = await import("./store");

    await expect(createRequest(submission, requester, WORKSPACE_ID)).rejects.toThrow("Insert ticket activity");
    expect(tripsTo("requests", "delete")).toHaveLength(1);
  });

  it("only discards an undecided request in its own workspace", async () => {
    tables.requests = [request("REQ-1"), request("REQ-2", { status: "approved" })];
    const { discardRequest } = await import("./store");

    expect(await discardRequest("REQ-1", WORKSPACE_ID)).toBe(true);
    expect(await discardRequest("REQ-2", WORKSPACE_ID)).toBe(false);
    expect(await discardRequest("REQ-1", "99999999-9999-4999-8999-999999999999")).toBe(false);
  });
});

describe("action and response guards", () => {
  const actionsSource = readFileSync(new URL("../app/actions.ts", import.meta.url), "utf8");
  const actionBody = (name: string) => {
    const body = actionsSource.slice(actionsSource.indexOf(`export async function ${name}(`));
    return body.slice(0, body.indexOf("\nexport async function "));
  };

  // Every review decision writes an activity row and a notification, so each one draws
  // on the demo write budget, not only approval.
  it.each(["approveRequestAction", "rejectRequestAction", "markDuplicateAction", "updateTicketAction", "postRequestMessageAction"])("meters %s against the demo write budget", (name) => {
    expect(actionBody(name)).toContain("await enforceDemoMutationBudget(user);");
  });

  it.each([
    ["postRequestMessageAction", "requestMessageSchema.parse(", "await postRequestMessage("],
    ["rejectRequestAction", "requestRejectionSchema.parse(", "await rejectRequest("],
    ["markDuplicateAction", "duplicateReviewSchema.parse(", "await markDuplicate("],
  ])("validates %s input before writing", (name, parse, write) => {
    const body = actionBody(name);
    expect(body).toContain(parse);
    expect(body.indexOf(parse)).toBeLessThan(body.indexOf(write));
  });

  it("runs the message guards in order and takes the role from the workspace", () => {
    const body = actionBody("postRequestMessageAction");
    const steps = [
      "await requireTrustedActionRequest();",
      "await requireActionWorkspace(formData);",
      "await enforceDemoMutationBudget(user);",
      "await enforceRateLimit({",
      "requestMessageSchema.parse(",
      "isWorkspaceAdmin(membership.role)",
      "await postRequestMessage(",
    ].map((step) => body.indexOf(step));

    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  // An upload is the slowest step, and a request saved before it could be left with no
  // triage. Admins hear about the request only once every part of it is saved.
  it("uploads before saving a request, announces it last, and rolls back on failure", () => {
    const body = actionBody("submitRequestAction");
    const steps = [
      "await uploadRequestAttachments(attachments, workspace.id)",
      "await createRequest(input, user, workspace.id)",
      "await createRequestAttachment(request.id, upload, workspace.id)",
      "await saveTriageResult(request.id, triage, workspace.id)",
      "await announceRequest(request, user)",
      "await discardRequest(requestId, workspace.id)",
      "if (removed) await removeUploadedAttachments(",
    ].map((step) => body.indexOf(step));

    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  // Only PublicError text reaches the form. A plain Error here told the user nothing
  // about which file was refused or why.
  it("tells the user why an attachment was refused", () => {
    const validation = actionsSource.slice(actionsSource.indexOf("async function validateAttachmentSignature("), actionsSource.indexOf("async function removeUploadedAttachments("));

    expect(validation).not.toContain("throw new Error(");
    expect(validation).toContain('throw new PublicError("Attachments must be JPG, PNG, WebP, PDF, DOCX, TXT, CSV, or JSON files.");');
  });

  it("sends the baseline security headers on every route", () => {
    const configSource = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");

    expect(configSource).toContain('source: "/:path*", headers: securityHeaders');
    for (const header of ["X-Content-Type-Options", "X-Frame-Options", "Content-Security-Policy", "Referrer-Policy", "Permissions-Policy"]) {
      expect(configSource).toContain(`key: "${header}"`);
    }
  });

  it("does not put a thrown error message in the activate redirect", () => {
    const routeSource = readFileSync(new URL("../app/w/[workspaceSlug]/activate/route.ts", import.meta.url), "utf8");

    expect(routeSource).not.toContain("error.message");
  });
});
