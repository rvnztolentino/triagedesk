"use client";

import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import React from "react";
import { ListSearch } from "@/components/list-search";
import { cn } from "@/lib/utils";
import { sentenceCase } from "@/lib/format";
import { AGING_TICKET_DAYS, priorities, ticketStatuses } from "@/lib/schema";
import { ticketsHref, type TicketRouteState } from "@/lib/ticket-links";

// The menus share the row evenly, so a long department or assignee name cannot push
// one onto a row of its own.
const FILTER_SELECT = "select min-w-0 flex-1 basis-[140px] text-ellipsis sm:min-w-[130px] sm:basis-0";

function matchesCurrentLocation(href: string) {
  const nextUrl = new URL(href, window.location.origin);
  return nextUrl.pathname === window.location.pathname && nextUrl.search === window.location.search;
}

function normalizedPage(value: string | null) {
  const page = Number(value);
  return Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
}

function matchesCurrentRouteState(href: string, current: TicketRouteState) {
  const nextUrl = new URL(href, window.location.origin);
  const nextFilter = nextUrl.searchParams.get("filter") || "all";
  const nextQuery = (nextUrl.searchParams.get("q") || "").trim();
  const nextPage = normalizedPage(nextUrl.searchParams.get("page"));
  const nextPriority = nextUrl.searchParams.get("priority") || "all";
  const nextDept = nextUrl.searchParams.get("dept") || "all";
  const nextAssignee = nextUrl.searchParams.get("assignee") || "all";
  const nextSort = nextUrl.searchParams.get("sort") || "newest";
  const nextAge = nextUrl.searchParams.get("age") || "all";
  return (
    nextFilter === current.filter &&
    nextQuery === current.q &&
    nextPage === current.page &&
    nextPriority === current.priority &&
    nextDept === current.dept &&
    nextAssignee === current.assignee &&
    nextSort === (current.sort ?? "newest") &&
    nextAge === (current.age ?? "all")
  );
}

export function TicketsTableSkeleton() {
  return (
    <div className="card table-scroll">
      <div className="list">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="row-link" style={{ cursor: "default" }}>
            <div className="data-row" style={{ gridTemplateColumns: "92px 1fr auto" }}>
              <div className="h-3.5 w-14 animate-pulse rounded bg-surface-hover" />
              <div>
                <div className="h-4 w-52 animate-pulse rounded bg-surface-hover" />
                <div className="mt-2 h-3 w-64 animate-pulse rounded bg-surface-hover" />
              </div>
              <div className="flex gap-2">
                <div className="h-5 w-16 animate-pulse rounded-full bg-surface-hover" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-surface-hover" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TicketsTableShell({
  current,
  assignees,
  departments,
  workspaceSlug,
  children,
}: {
  current: TicketRouteState;
  // Left out for requesters, who cannot filter by assignee or see due dates.
  assignees?: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  workspaceSlug?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [tableLoading, setTableLoading] = React.useState(false);
  const { filter, q: query, priority, dept, assignee, sort = "newest", age = "all" } = current;

  // Clear the skeleton the moment new route state arrives from the server. Done
  // during render (not in an effect) so it happens in one pass.
  const routeKey = JSON.stringify(current);
  const [seenRouteKey, setSeenRouteKey] = React.useState(routeKey);
  if (routeKey !== seenRouteKey) {
    setSeenRouteKey(routeKey);
    setTableLoading(false);
  }

  React.useEffect(() => {
    if (!tableLoading) return;
    const timeout = window.setTimeout(() => setTableLoading(false), 10000);
    return () => window.clearTimeout(timeout);
  }, [tableLoading]);

  function isCurrentHref(href: string) {
    return matchesCurrentLocation(href) || matchesCurrentRouteState(href, current);
  }

  const handleSearch = React.useCallback((href: string) => {
    if (!matchesCurrentLocation(href)) setTableLoading(true);
    router.replace(href, { scroll: false });
  }, [router]);

  function handleSelectNavigate(href: string) {
    if (isCurrentHref(href)) return;
    setTableLoading(true);
    router.push(href);
  }

  return (
    <div aria-busy={tableLoading ? true : undefined}>
      <div className="filter-bar" role="search">
        <ListSearch label="Search tickets" query={query} onSearch={handleSearch} />
        <select
          className={FILTER_SELECT}
          aria-label="Filter by status"
          value={filter}
          onChange={(event) => handleSelectNavigate(ticketsHref(workspaceSlug, current, { filter: event.target.value, page: 1 }))}
        >
          <option value="all">All statuses</option>
          <option value="active">All active</option>
          <option value="resolved">Resolved or closed</option>
          {ticketStatuses.map((status) => (
            <option key={status} value={status === "resolved" ? "resolved-only" : status}>{sentenceCase(status)}</option>
          ))}
        </select>
        <select
          className={FILTER_SELECT}
          aria-label="Filter by priority"
          value={priority}
          onChange={(event) => handleSelectNavigate(ticketsHref(workspaceSlug, current, { priority: event.target.value, page: 1 }))}
        >
          <option value="all">All priorities</option>
          <option value="urgent">High or critical</option>
          {priorities.map((p) => (
            <option key={p} value={p}>{sentenceCase(p)}</option>
          ))}
        </select>
        <select
          className={FILTER_SELECT}
          aria-label="Filter by department"
          value={dept}
          onChange={(event) => handleSelectNavigate(ticketsHref(workspaceSlug, current, { dept: event.target.value, page: 1 }))}
        >
          <option value="all">All departments</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        {assignees ? (
          <select
            className={FILTER_SELECT}
            aria-label="Filter by assignee"
            value={assignee}
            onChange={(event) => handleSelectNavigate(ticketsHref(workspaceSlug, current, { assignee: event.target.value, page: 1 }))}
          >
            <option value="all">All assignees</option>
            <option value="me">Assigned to me</option>
            <option value="unassigned">Unassigned</option>
            {assignees.map((member) => (
              <option key={member.id} value={member.id}>{member.name}</option>
            ))}
          </select>
        ) : null}
        <select
          className={FILTER_SELECT}
          aria-label="Sort tickets"
          value={sort}
          onChange={(event) => handleSelectNavigate(ticketsHref(workspaceSlug, current, { sort: event.target.value, page: 1 }))}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="updated">Recently updated</option>
          <option value="priority">Most urgent first</option>
          {assignees ? <option value="due">Due soonest</option> : null}
        </select>
        {/* Set by links such as the dashboard's Overdue card. There is no menu for it, so
            this shows that it is on and turns it off. */}
        {age !== "all" ? (
          <div className="basis-full">
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => handleSelectNavigate(ticketsHref(workspaceSlug, current, { age: "all", page: 1 }))}
            >
              {age === "overdue" ? "Overdue" : `Over ${AGING_TICKET_DAYS} days old`}
              <X size={13} aria-hidden="true" />
              <span className="sr-only">Remove filter</span>
            </button>
          </div>
        ) : null}
      </div>

      <div className={cn(tableLoading && "opacity-60")}>{tableLoading ? <TicketsTableSkeleton /> : children}</div>
    </div>
  );
}
