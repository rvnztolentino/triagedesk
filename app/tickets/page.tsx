import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft, ArrowRight, Building2, Ticket, UserCheck } from "lucide-react";
import { TicketDue } from "@/components/ticket-due";
import { requireWorkspaceContext } from "@/lib/auth";
import { formatDate, sentenceCase } from "@/lib/format";
import { priorityHue } from "@/lib/hues";
import {
  globalSearchQuerySchema,
  priorities,
  ticketSorts,
  ticketStatuses,
  type TicketListFilter,
  type TicketSort,
} from "@/lib/schema";
import { firstValue, pageNumber, type SearchParam } from "@/lib/search-params";
import { listDepartments, listTickets, TICKETS_PER_PAGE } from "@/lib/store";
import { getRuntimeSetupStatus } from "@/lib/supabase";
import { scopedWorkspaceHref } from "@/lib/workspace-routing";
import { ticketsHref, type TicketRouteState } from "@/lib/ticket-links";
import { listTicketAssignees } from "@/lib/workspaces";
import { TicketsTableShell, TicketsTableSkeleton } from "./tickets-table-shell";

export const dynamic = "force-dynamic";

export interface TicketParams {
  filter?: SearchParam;
  q?: SearchParam;
  page?: SearchParam;
  priority?: SearchParam;
  dept?: SearchParam;
  assignee?: SearchParam;
  sort?: SearchParam;
  age?: SearchParam;
}

// Anything the URL offers that is not a real choice falls back to the default.
function oneOf<T extends string>(value: SearchParam, options: readonly T[], fallback: T): T {
  return options.find((option) => option === firstValue(value)) ?? fallback;
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

async function TicketTable({
  current,
  deptNames,
  assigneeNames,
  isAdmin,
  userId,
  workspaceId,
  workspaceSlug,
}: {
  current: TicketRouteState;
  deptNames: Record<string, string>;
  assigneeNames: Record<string, string>;
  isAdmin: boolean;
  userId: string;
  workspaceId: string;
  workspaceSlug?: string;
}) {
  const { filter, q: query, priority, dept, assignee, sort, age } = current;
  const search = query ? globalSearchQuerySchema.safeParse(query) : undefined;
  const searchInvalid = search !== undefined && !search.success;
  const { items: visibleTickets, total, page: currentPage } = searchInvalid
    ? { items: [], total: 0, page: 1 }
    : await listTickets(
        {
          status: filter === "all" ? undefined : (filter as TicketListFilter["status"]),
          priority: priority === "all" ? undefined : (priority as TicketListFilter["priority"]),
          department: dept === "all" ? undefined : dept,
          // TicketListView has already limited this to "me", "unassigned", or a current
          // admin's id. An assignee who is no longer an admin here counts as unassigned.
          assignee:
            assignee === "all" ? undefined
            : assignee === "unassigned" ? { noneOf: Object.keys(assigneeNames) }
            : { id: assignee === "me" ? userId : assignee },
          aging: age === "aging",
          overdue: age === "overdue",
          term: search?.data,
          sort: (sort ?? "newest") as TicketSort,
          page: current.page,
          requesterUserId: isAdmin ? undefined : userId,
        },
        workspaceId,
      );
  const totalPages = Math.max(1, Math.ceil(total / TICKETS_PER_PAGE));
  const pageStart = (currentPage - 1) * TICKETS_PER_PAGE;
  const setup = getRuntimeSetupStatus();
  const isSetupRequired = setup.missing.length > 0;
  const hasFilters = query.length > 0 || priority !== "all" || dept !== "all" || assignee !== "all" || filter !== "all" || age !== "all";

  return (
    <>
      {visibleTickets.length === 0 ? (
        <div className="card">
          <div className="empty">
            <div className="empty-glyph">
              <Ticket size={22} />
            </div>
            <div style={{ fontWeight: 600, color: "var(--fg)" }}>
              {isSetupRequired ? "Setup required" : searchInvalid ? "Search is too short or too long" : hasFilters ? "No tickets match" : "No tickets found"}
            </div>
            <div style={{ maxWidth: "40ch", fontSize: 13.5 }}>
              {isSetupRequired
                ? "Database and AI triage configuration must be completed."
                : searchInvalid
                  ? "Use between 2 and 200 characters, including at least 2 letters or numbers."
                : hasFilters
                  ? "Try clearing filters or a different search."
                  : isAdmin
                    ? "Tickets will appear here after requests are approved."
                    : "Your approved requests will appear here as tickets."}
            </div>
          </div>
        </div>
      ) : (
        <div className="card table-scroll">
          <div className="list">
            {visibleTickets.map((ticket) => (
              <Link key={ticket.id} href={scopedWorkspaceHref(workspaceSlug, `/tickets/${ticket.id}`)} className="row-link">
                <div className="data-row" style={{ gridTemplateColumns: "84px 1fr auto" }}>
                  <span className="mono faint" style={{ fontSize: 12 }}>
                    {ticket.id}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{ticket.title}</div>
                    <div className="cluster wrap" style={{ gap: 10, marginTop: 5 }}>
                      <span className="chip" style={{ padding: "2px 8px", fontSize: 11 }}>
                        <Building2 size={11} /> {deptNames[ticket.department] ?? capitalize(ticket.department)}
                      </span>
                      {ticket.assigneeUserId && assigneeNames[ticket.assigneeUserId] ? (
                        <span className="chip" style={{ padding: "2px 8px", fontSize: 11 }}>
                          <UserCheck size={11} /> {assigneeNames[ticket.assigneeUserId]}
                        </span>
                      ) : null}
                      {isAdmin ? <TicketDue ticket={ticket} /> : null}
                      <span className="faint" style={{ fontSize: 11.5 }}>
                        {ticket.location || "No location"} · updated {formatDate(ticket.updatedAt)}
                      </span>
                    </div>
                  </div>
                  <div className="cluster" style={{ gap: 10 }}>
                    <span className="badge" data-hue={priorityHue(ticket.priority)}>
                      {sentenceCase(ticket.priority)}
                    </span>
                    <span className="badge" data-hue="neutral">
                      {sentenceCase(ticket.status)}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {totalPages > 1 ? (
        <div className="between wrap" style={{ marginTop: 6, gap: 12 }}>
          <span className="faint tabular-nums" style={{ fontSize: 12.5 }}>
            Showing {pageStart + 1}-{pageStart + visibleTickets.length} of {total}
          </span>
          <div className="cluster" style={{ gap: 8 }}>
            <Link
              aria-disabled={currentPage <= 1}
              href={ticketsHref(workspaceSlug, current, { page: Math.max(1, currentPage - 1) })}
              className="btn btn--sm"
              style={currentPage <= 1 ? { opacity: 0.5, pointerEvents: "none" } : undefined}
            >
              <ArrowLeft size={14} /> Prev
            </Link>
            <span className="faint tabular-nums" style={{ fontSize: 12.5 }}>
              Page {currentPage} of {totalPages}
            </span>
            <Link
              aria-disabled={currentPage >= totalPages}
              href={ticketsHref(workspaceSlug, current, { page: Math.min(totalPages, currentPage + 1) })}
              className="btn btn--sm"
              style={currentPage >= totalPages ? { opacity: 0.5, pointerEvents: "none" } : undefined}
            >
              Next <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      ) : null}
    </>
  );
}

export async function TicketListView({ searchParams, workspaceSlug }: { searchParams: Promise<TicketParams>; workspaceSlug?: string }) {
  const { user, workspace, membership } = await requireWorkspaceContext(workspaceSlug);
  const params = await searchParams;
  const isAdmin = membership.role === "admin" || membership.role === "owner";
  const [departments, assignees] = await Promise.all([
    listDepartments(workspace.id),
    listTicketAssignees(workspace.id, user.id),
  ]);
  const assigneeNames = Object.fromEntries(assignees.map((member) => [member.id, member.name]));
  const current: TicketRouteState = {
    filter: oneOf(params.filter, ["all", "active", "resolved", "resolved-only", ...ticketStatuses], "all"),
    q: firstValue(params.q).trim(),
    page: pageNumber(params.page),
    priority: oneOf(params.priority, ["all", "urgent", ...priorities], "all"),
    dept: oneOf(params.dept, ["all", ...departments.map((department) => department.id)], "all"),
    // Requesters only see their own tickets, so the assignee filter is admin-only.
    assignee: isAdmin ? oneOf(params.assignee, ["all", "me", "unassigned", ...Object.keys(assigneeNames)], "all") : "all",
    sort: oneOf(params.sort, isAdmin ? ticketSorts : ticketSorts.filter((sort) => sort !== "due"), "newest"),
    // Due dates are for admins, so the filter and sort that reveal them are too.
    age: oneOf(params.age, isAdmin ? ["all", "overdue", "aging"] : ["all", "aging"], "all"),
  };
  const deptOptions = departments.map((d) => ({ id: d.id, name: d.name }));
  const deptNames = Object.fromEntries(deptOptions.map((d) => [d.id, d.name]));

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-5">
      <div className="page-head">
        <h1 className="page-title">
          {isAdmin ? "Ticket board" : "Tickets you submitted"}
        </h1>
        <p className="page-sub">
          {isAdmin ? "Manage and track all operations requests." : "Track requests submitted from your account."}
        </p>
      </div>

      <TicketsTableShell
        current={current}
        // "Me" is already its own choice.
        assignees={isAdmin ? assignees.filter((member) => member.id !== user.id) : undefined}
        departments={deptOptions}
        workspaceSlug={workspaceSlug}
      >
        <Suspense key={JSON.stringify(current)} fallback={<TicketsTableSkeleton />}>
          <TicketTable
            current={current}
            deptNames={deptNames}
            assigneeNames={assigneeNames}
            isAdmin={isAdmin}
            userId={user.id}
            workspaceId={workspace.id}
            workspaceSlug={workspaceSlug}
          />
        </Suspense>
      </TicketsTableShell>
    </div>
  );
}

export default async function TicketList({ searchParams }: { searchParams: Promise<TicketParams> }) {
  return <TicketListView searchParams={searchParams} />;
}
