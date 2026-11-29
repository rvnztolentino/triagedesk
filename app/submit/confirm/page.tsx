import Link from "next/link";
import { ArrowRight, Building2, Check, Copy, FileText, MessageSquare, Plus, Sparkles, X, type LucideIcon } from "lucide-react";
import { AttachmentFileName } from "@/components/attachment-file-name";
import { RequestConversation } from "@/components/request-conversation";
import { isDemoUser, requireWorkspaceContext } from "@/lib/auth";
import { DEMO_SIGNUP_HREF } from "@/lib/demo-ui";
import { sentenceCase } from "@/lib/format";
import { priorityHue } from "@/lib/hues";
import { isOpenRequest, type RequestStatus } from "@/lib/schema";
import { getLatestRequestBundle, getRequestBundle, listDepartments } from "@/lib/store";
import { scopedWorkspaceHref } from "@/lib/workspace-routing";

export const dynamic = "force-dynamic";

// This page is both the receipt after submitting and where decision notifications
// link, so it has to say where the request stands now. `detail` follows the request id.
const STATUS_VIEW: Record<RequestStatus, { icon: LucideIcon; tone: "done" | "warn" | "danger" | "muted"; title: string; detail: string }> = {
  "needs-review": { icon: Check, tone: "done", title: "Thanks, it's in the queue", detail: "was triaged and queued for review." },
  "needs-info": { icon: MessageSquare, tone: "warn", title: "More information needed", detail: "is on hold until the requester replies below." },
  approved: { icon: Check, tone: "done", title: "Request approved", detail: "was approved and is now a ticket." },
  rejected: { icon: X, tone: "danger", title: "Request rejected", detail: "was reviewed and will not become a ticket." },
  duplicate: { icon: Copy, tone: "muted", title: "Already being tracked", detail: "was marked as a duplicate of an existing ticket." },
};

export async function SubmitConfirmView({ searchParams, requestId, workspaceSlug }: { searchParams?: Promise<{ id?: string }>; requestId?: string; workspaceSlug?: string }) {
  const { user, workspace, membership } = await requireWorkspaceContext(workspaceSlug);
  const href = (path: string) => scopedWorkspaceHref(workspaceSlug, path);
  const isAdmin = membership.role === "admin" || membership.role === "owner";
  const params = searchParams ? await searchParams : {};
  const targetRequestId = requestId ?? params.id;
  // Departments give the display name ("IT", not "it"). Read alongside the
  // bundle so the page waits on one round trip, not two.
  const [result, departments] = await Promise.all([
    targetRequestId
      ? getRequestBundle(targetRequestId, isAdmin ? undefined : user.id, workspace.id)
      : getLatestRequestBundle(isAdmin ? undefined : user.id, workspace.id),
    listDepartments(workspace.id),
  ]);

  if (!result) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <div className="card card-pad" style={{ textAlign: "center", padding: 28 }}>
          <div className="section-title">Request not found</div>
          <Link href={href("/submit")} className="btn btn--sm" style={{ marginTop: 14 }}>Submit a new request</Link>
        </div>
      </div>
    );
  }

  const { request, triage, attachments, messages, ticket } = result;
  const { icon: StatusIcon, tone, title, detail } = STATUS_VIEW[request.status];
  const byRules = triage.source === "rules";
  const toneColor = `var(--${tone})`;

  return (
    <div className="max-w-lg mx-auto py-8">
      <div className="card card-pad reveal" style={{ padding: 28, textAlign: "center" }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 14,
            margin: "0 auto 16px",
            display: "grid",
            placeItems: "center",
            background: `color-mix(in srgb, ${toneColor} 12%, transparent)`,
            color: toneColor,
            border: `1px solid color-mix(in srgb, ${toneColor} 30%, transparent)`,
          }}
        >
          <StatusIcon size={24} strokeWidth={2.2} aria-hidden="true" />
        </div>
        <h1 style={{ fontSize: 21, fontWeight: 650, letterSpacing: "-0.02em", marginTop: 8 }}>{title}</h1>
        <p className="muted" style={{ marginTop: 8, fontSize: 13.5 }}>
          Request <span className="mono">{request.id}</span> {detail}
        </p>

        {request.status === "rejected" ? (
          <div className="callout" style={{ marginTop: 18, textAlign: "left" }}>
            <div className="label">Reason</div>
            <p style={{ marginTop: 6, fontSize: 13.5, overflowWrap: "anywhere" }}>
              {request.decisionNote ?? "No reason was recorded for this request."}
            </p>
          </div>
        ) : null}

        <div className="card card-pad" style={{ marginTop: 20, textAlign: "left", background: "var(--surface-2)" }}>
          <div className="between" style={{ marginBottom: 10 }}>
            <div className="eyebrow cluster" style={{ gap: 6 }}>{byRules ? null : <Sparkles size={13} aria-hidden="true" />} {byRules ? "Suggested by keyword rules" : "Suggested by AI"}</div>
          </div>
          <div style={{ fontWeight: 650, fontSize: 15.5 }}>{triage.title}</div>
          <div className="cluster wrap" style={{ gap: 8, marginTop: 12 }}>
            <span className="badge" data-hue={priorityHue(triage.priority)}>{sentenceCase(triage.priority)}</span>
            <span className="chip"><Building2 size={13} /> {departments.find((d) => d.id === triage.department)?.name ?? sentenceCase(triage.department)}</span>
            <span className="chip">{triage.category}</span>
          </div>
          <div className="ai-reason" style={{ marginTop: 12 }}>{triage.priorityReasoning}</div>

          {attachments.length > 0 ? (
            <div className="cluster wrap" style={{ gap: 8, marginTop: 14 }}>
              {attachments.map((attachment) => (
                <a key={attachment.id} href={href(`/attachments/${attachment.id}`)} className="chip">
                  <FileText size={13} /> <AttachmentFileName fileName={attachment.fileName} />
                </a>
              ))}
            </div>
          ) : null}

        </div>

        {ticket ? (
          <div className="callout between wrap" style={{ marginTop: 14, gap: 10, textAlign: "left", fontSize: 13 }}>
            <span>
              Tracked in <span className="mono">{ticket.id}</span>
            </span>
            <span className="badge" data-hue="neutral">{sentenceCase(ticket.status)}</span>
          </div>
        ) : null}
        {request.status === "duplicate" && ticket && !isAdmin ? (
          <p className="field-hint" style={{ marginTop: 8 }}>You&apos;ll get a notification here when its status changes.</p>
        ) : null}

        {/* The one moment a demo visitor has seen the product actually work on their
            own words, the highest-intent place in the whole demo to ask. */}
        {isDemoUser(user) ? (
          <div className="callout callout--accent" style={{ marginTop: 18, textAlign: "left" }}>
            <div className="eyebrow">{byRules ? "The AI was unavailable" : "That was real AI triage"}</div>
            <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
              {byRules
                ? "Keyword rules chose the title, priority, and department above, so your request still reached the queue."
                : "A live model read what you wrote and suggested the title, priority, and department above."}{" "}
              Create a free account to do this in a workspace that lasts. This one deletes
              itself when the demo expires, and nothing in it carries over.
            </p>
            <Link href={DEMO_SIGNUP_HREF} className="btn btn--primary btn--sm" style={{ marginTop: 12 }}>
              Create free account <ArrowRight size={14} />
            </Link>
          </div>
        ) : null}

        <div className="cluster" style={{ gap: 10, marginTop: 20, justifyContent: "center" }}>
          <Link href={href("/submit")} className="btn btn--sm">
            <Plus size={14} /> Submit another
          </Link>
          {isAdmin ? (
            <Link href={href(`/review/${request.id}`)} className="btn btn--primary btn--sm">
              {isOpenRequest(request.status) ? "Review request" : "View review"} <ArrowRight size={14} />
            </Link>
          ) : ticket?.canOpen ? (
            <Link href={href(`/tickets/${ticket.id}`)} className="btn btn--primary btn--sm">
              View ticket <ArrowRight size={14} />
            </Link>
          ) : (
            <Link href={href("/requests")} className="btn btn--primary btn--sm">
              View my requests <ArrowRight size={14} />
            </Link>
          )}
        </div>
      </div>

      <RequestConversation requestId={request.id} messages={messages} workspaceSlug={workspaceSlug} />
    </div>
  );
}

export default async function SubmitConfirm({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  return <SubmitConfirmView searchParams={searchParams} />;
}
