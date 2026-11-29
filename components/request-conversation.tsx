import { RequestReplyForm } from "@/components/request-reply-form";
import { relativeTime } from "@/lib/format";
import type { RequestMessageRecord } from "@/lib/schema";
import { mentionsHazard } from "@/lib/triage";

// The conversation between a requester and the team, shown on the request, review, and
// ticket pages. Both sides read all of it. The messages stay server-rendered so their
// relative times cannot differ between the server and the browser.
export function RequestConversation({
  requestId,
  messages,
  workspaceSlug,
  canAskForInfo = false,
}: {
  requestId: string;
  messages: RequestMessageRecord[];
  workspaceSlug?: string;
  canAskForInfo?: boolean;
}) {
  return (
    <section className="card" style={{ marginTop: 16 }} aria-label="Conversation">
      <div className="panel-head">
        <h2 className="section-title">Conversation</h2>
        <span className="eyebrow">Requester and team</span>
      </div>
      <div className="card-pad stack" style={{ gap: 16 }}>
        {messages.length === 0 ? (
          <p className="muted" style={{ fontSize: 13 }}>No messages yet.</p>
        ) : (
          messages.map((message) => (
            <div key={message.id}>
              <div className="cluster wrap" style={{ gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>{message.authorName}</span>
                {message.fromStaff ? <span className="badge" data-hue="neutral">Team</span> : null}
                {/* Worked out from the text, so it shows even if raising the priority or
                    sending the alert failed. */}
                {!message.fromStaff && mentionsHazard(message.body) ? <span className="badge" data-hue="danger">Possible hazard</span> : null}
                <span className="faint" style={{ fontSize: 11.5 }}>{relativeTime(message.createdAt)}</span>
              </div>
              <p style={{ fontSize: 13.5, marginTop: 4, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.body}</p>
            </div>
          ))
        )}
        <RequestReplyForm requestId={requestId} workspaceSlug={workspaceSlug} canAskForInfo={canAskForInfo} />
      </div>
    </section>
  );
}
