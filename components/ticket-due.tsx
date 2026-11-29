import { CalendarClock } from "lucide-react";
import { isOverdue } from "@/lib/due-dates";
import { relativeTime } from "@/lib/format";
import type { TicketRecord } from "@/lib/schema";

// When an active ticket is due. Admins only: to a requester it would read as a promise.
// The words carry the meaning, so the color is never the only sign that it is late.
export function TicketDue({ ticket }: { ticket: Pick<TicketRecord, "status" | "dueAt"> }) {
  if (!ticket.dueAt || ticket.status === "resolved" || ticket.status === "closed") return null;
  const overdue = isOverdue(ticket);

  return (
    <span className="chip" style={{ padding: "2px 8px", fontSize: 11, color: overdue ? "var(--danger)" : undefined }}>
      <CalendarClock size={11} aria-hidden="true" /> {overdue ? "Overdue, due" : "Due"} {relativeTime(ticket.dueAt)}
    </span>
  );
}
