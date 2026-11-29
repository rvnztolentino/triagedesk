import { scopedWorkspaceHref } from "@/lib/workspace-routing";

export interface TicketRouteState {
  filter: string;
  q: string;
  page: number;
  priority: string;
  dept: string;
  assignee: string;
  sort?: string;
  age?: string;
}

const DEFAULT_TICKET_ROUTE: TicketRouteState = { filter: "all", q: "", page: 1, priority: "all", dept: "all", assignee: "all" };

// A link to the ticket list with only these filters set.
export function ticketListHref(workspaceSlug: string | undefined, filters: Partial<TicketRouteState>) {
  return ticketsHref(workspaceSlug, DEFAULT_TICKET_ROUTE, filters);
}

export function ticketsHref(
  workspaceSlug: string | undefined,
  current: TicketRouteState,
  next: Partial<TicketRouteState>
) {
  const nextParams = new URLSearchParams();
  nextParams.set("filter", next.filter ?? current.filter);
  const nextQuery = next.q ?? current.q;
  if (nextQuery) nextParams.set("q", nextQuery);
  const nextPriority = next.priority ?? current.priority;
  if (nextPriority && nextPriority !== "all") nextParams.set("priority", nextPriority);
  const nextDept = next.dept ?? current.dept;
  if (nextDept && nextDept !== "all") nextParams.set("dept", nextDept);
  const nextAssignee = next.assignee ?? current.assignee;
  if (nextAssignee && nextAssignee !== "all") nextParams.set("assignee", nextAssignee);
  const nextSort = next.sort ?? current.sort;
  if (nextSort && nextSort !== "newest") nextParams.set("sort", nextSort);
  const nextAge = next.age ?? current.age;
  if (nextAge && nextAge !== "all") nextParams.set("age", nextAge);
  nextParams.set("page", String(next.page ?? current.page));
  return scopedWorkspaceHref(workspaceSlug, `/tickets?${nextParams.toString()}`);
}
