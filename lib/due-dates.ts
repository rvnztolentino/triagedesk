import { finishedTicketStatuses, priorityRank, type Priority, type TicketRecord, type TicketStatus } from "@/lib/schema";

// How long a ticket has to be resolved, counting nights and weekends. Keep in step with
// ticket_due_interval() in supabase/schema.sql, which covers existing tickets and demos.
export const DUE_HOURS: Record<Priority, number> = {
  critical: 4,
  high: 24,
  medium: 3 * 24,
  low: 7 * 24,
};

function isFinished(status: TicketStatus) {
  return (finishedTicketStatuses as readonly TicketStatus[]).includes(status);
}

export function ticketDueAt(priority: Priority, from: string) {
  return new Date(new Date(from).getTime() + DUE_HOURS[priority] * 60 * 60 * 1000).toISOString();
}

// The due date after an update.
export function nextTicketDueAt(
  ticket: Pick<TicketRecord, "status" | "priority" | "createdAt" | "dueAt">,
  next: { status: TicketStatus; priority: Priority },
  now: string,
): string | undefined {
  // A finished ticket keeps the date it was working toward.
  if (isFinished(next.status)) return ticket.dueAt;
  // Reopened work gets a full window instead of starting out overdue.
  if (isFinished(ticket.status)) return ticketDueAt(next.priority, now);
  if (ticket.priority === next.priority) return ticket.dueAt;

  const fromNow = ticketDueAt(next.priority, now);
  if (!ticket.dueAt) return fromNow;

  // Raising never gives more time, and does not count time spent at the lower priority.
  // Lowering never gives less.
  const raised = priorityRank(next.priority) > priorityRank(ticket.priority);
  const candidate = raised ? fromNow : ticketDueAt(next.priority, ticket.createdAt);
  const candidateIsSooner = new Date(candidate).getTime() < new Date(ticket.dueAt).getTime();
  return candidateIsSooner === raised ? candidate : ticket.dueAt;
}

export function isOverdue(ticket: { status: TicketStatus; dueAt?: string }, now = Date.now()) {
  return Boolean(ticket.dueAt) && !isFinished(ticket.status) && new Date(ticket.dueAt!).getTime() < now;
}
