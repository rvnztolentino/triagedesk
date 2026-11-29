import Link from "next/link";
import { ArrowLeft, ArrowRight, ClipboardList, MapPin, Search, Ticket } from "lucide-react";
import { requireWorkspaceContext } from "@/lib/auth";
import { formatDate, sentenceCase } from "@/lib/format";
import { globalSearchQuerySchema, requestStatuses, requestStatusSchema, type RequestListItem } from "@/lib/schema";
import { listRequests, REQUESTS_PER_PAGE } from "@/lib/store";
import { getRuntimeSetupStatus } from "@/lib/supabase";
import { scopedWorkspaceHref } from "@/lib/workspace-routing";

export const dynamic = "force-dynamic";

// Far past any real page, and small enough to stay a valid database offset.
const MAX_PAGE = 10_000;

export interface RequestListParams {
  status?: string | string[];
  q?: string | string[];
  page?: string | string[];
}

// A repeated query parameter arrives as an array. Only the first value is used.
function firstValue(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function pageNumber(value: string) {
  const page = Math.floor(Number(value));
  return page >= 1 ? Math.min(page, MAX_PAGE) : 1;
}

function RequestRow({ item, isAdmin }: { item: RequestListItem; isAdmin: boolean }) {
  // Stacks on a phone instead of scrolling sideways like the ticket list, which would
  // push the status, the reason to open this page, off screen.
  return (
    <div className="data-row grid-cols-1 gap-2 sm:grid-cols-[84px_minmax(0,1fr)_auto] sm:gap-3.5">
      <span className="mono faint" style={{ fontSize: 12 }}>{item.id}</span>
      <div style={{ minWidth: 0 }}>
        <div className="truncate" style={{ fontWeight: 600 }}>{item.title ?? item.description}</div>
        <div className="cluster wrap" style={{ gap: 10, marginTop: 5 }}>
          {item.ticket ? (
            <span className="chip" style={{ padding: "2px 8px", fontSize: 11 }}>
              <Ticket size={11} aria-hidden="true" /> {item.ticket.id} · {sentenceCase(item.ticket.status)}
            </span>
          ) : null}
          <span className="faint cluster" style={{ gap: 5, fontSize: 11.5 }}>
            <MapPin size={11} aria-hidden="true" /> {item.location || "No location"}
          </span>
          <span className="faint" style={{ fontSize: 11.5 }}>
            {isAdmin ? `${item.contactName || "Anonymous"} · ` : ""}{formatDate(item.createdAt)}
          </span>
        </div>
      </div>
      <span className="badge justify-self-start" data-hue="neutral">{sentenceCase(item.status)}</span>
    </div>
  );
}

// Every request in the workspace for admins, and only their own for requesters. The
// tickets pages leave out anything undecided, rejected, or closed as a duplicate.
export async function RequestListView({ searchParams, workspaceSlug }: { searchParams: Promise<RequestListParams>; workspaceSlug?: string }) {
  const { user, workspace, membership } = await requireWorkspaceContext(workspaceSlug);
  const isAdmin = membership.role === "admin" || membership.role === "owner";
  const params = await searchParams;
  const status = requestStatusSchema.safeParse(firstValue(params.status)).data;
  const query = firstValue(params.q).trim();
  const search = query ? globalSearchQuerySchema.safeParse(query) : undefined;
  const isSetupRequired = getRuntimeSetupStatus().missing.length > 0;

  const { items, total, page } = search && !search.success
    ? { items: [], total: 0, page: 1 }
    : await listRequests(
        { status, term: search?.data, page: pageNumber(firstValue(params.page)), requesterUserId: isAdmin ? undefined : user.id },
        workspace.id,
      );

  const href = (path: string) => scopedWorkspaceHref(workspaceSlug, path);
  const pageHref = (target: number) => {
    const next = new URLSearchParams();
    if (status) next.set("status", status);
    if (query) next.set("q", query);
    next.set("page", String(target));
    return href(`/requests?${next.toString()}`);
  };
  const totalPages = Math.max(1, Math.ceil(total / REQUESTS_PER_PAGE));
  const hasFilters = Boolean(status || query);

  let emptyTitle = "No requests yet";
  let emptyText = isAdmin ? "Requests appear here as soon as they are submitted." : "Requests you submit will appear here with their status.";
  if (isSetupRequired) {
    emptyTitle = "Setup required";
    emptyText = "Database and AI triage configuration must be completed.";
  } else if (search && !search.success) {
    emptyTitle = "Search is too short or too long";
    emptyText = "Use between 2 and 200 characters, including at least 2 letters or numbers.";
  } else if (hasFilters) {
    emptyTitle = "No requests match";
    emptyText = "Try a different status or search.";
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-5">
      <div className="page-head">
        <h1 className="page-title">{isAdmin ? "All requests" : "My requests"}</h1>
        <p className="page-sub">
          {isAdmin ? "Every request in this workspace, including the ones already decided." : "Everything you've submitted and where it stands."}
        </p>
      </div>

      {/* A plain GET form: it needs no client code and resets to page 1 on its own.
          The key refreshes the fields when the URL changes without a full reload. */}
      <form key={`${status ?? ""}:${query}`} method="get" action={href("/requests")} role="search" className="cluster wrap" style={{ gap: 10 }}>
        <div className="relative w-full sm:w-[260px]">
          <label htmlFor="request-search" className="sr-only">Search requests</label>
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input id="request-search" name="q" type="search" maxLength={200} defaultValue={query} placeholder="Search requests…" className="input" style={{ paddingLeft: 30 }} />
        </div>
        <label htmlFor="request-status" className="sr-only">Filter by status</label>
        <select id="request-status" name="status" defaultValue={status ?? ""} className="select min-w-0 flex-1 sm:w-auto sm:flex-none">
          <option value="">All statuses</option>
          {requestStatuses.map((value) => (
            <option key={value} value={value}>{sentenceCase(value)}</option>
          ))}
        </select>
        <button type="submit" className="btn btn--sm">Apply</button>
        {hasFilters ? <Link href={href("/requests")} className="btn btn--ghost btn--sm">Clear</Link> : null}
      </form>

      {items.length === 0 ? (
        <div className="card">
          <div className="empty">
            <div className="empty-glyph"><ClipboardList size={22} aria-hidden="true" /></div>
            <div style={{ fontWeight: 600, color: "var(--fg)" }}>{emptyTitle}</div>
            <div style={{ maxWidth: "40ch", fontSize: 13.5 }}>{emptyText}</div>
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="list">
            {items.map((item) =>
              // A request with no triage result has no page to open.
              item.title === undefined ? (
                <div key={item.id} style={{ padding: "14px 18px" }}><RequestRow item={item} isAdmin={isAdmin} /></div>
              ) : (
                <Link key={item.id} href={href(isAdmin ? `/review/${item.id}` : `/requests/${item.id}`)} className="row-link">
                  <RequestRow item={item} isAdmin={isAdmin} />
                </Link>
              )
            )}
          </div>
        </div>
      )}

      {totalPages > 1 ? (
        <nav className="between wrap" style={{ gap: 12 }} aria-label="Request pages">
          <span className="faint tabular-nums" style={{ fontSize: 12.5 }}>
            Page {page} of {totalPages} · {total} requests
          </span>
          <div className="cluster" style={{ gap: 8 }}>
            {page > 1 ? <Link href={pageHref(page - 1)} className="btn btn--sm"><ArrowLeft size={14} /> Prev</Link> : null}
            {page < totalPages ? <Link href={pageHref(page + 1)} className="btn btn--sm">Next <ArrowRight size={14} /></Link> : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

export default async function RequestList({ searchParams }: { searchParams: Promise<RequestListParams> }) {
  return <RequestListView searchParams={searchParams} />;
}
