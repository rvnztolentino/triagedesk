import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const formSource = source("../components/review-decision-form.tsx");
const duplicateFormSource = source("../components/duplicate-review-form.tsx");
const ticketFormSource = source("../components/ticket-update-form.tsx");
const reviewPageSource = source("../app/review/[id]/page.tsx");
const ticketPageSource = source("../app/tickets/[id]/page.tsx");
const confirmPageSource = source("../app/submit/confirm/page.tsx");

describe("review decision form", () => {
  // Rejecting locks the request for good, the same as the other one-way actions that
  // already ask first (remove member, delete invite, leave workspace).
  it("asks before rejecting a request", () => {
    const rejectButton = formSource.slice(formSource.indexOf("formAction={rejectAction}"), formSource.indexOf("<X size={15} /> Reject"));

    expect(rejectButton).toContain('if (!window.confirm("Reject this request? This cannot be undone.")) event.preventDefault();');
  });

  it("does not ask before approving", () => {
    const approveButton = formSource.slice(formSource.indexOf("<SubmitButton pending={approvePending}"), formSource.indexOf("<Check size={15} /> Approve"));

    expect(approveButton).not.toContain("window.confirm");
  });

  // Approve is the form's default action, so Enter in the title field used to
  // approve the request mid-edit.
  it("stops Enter in a text field from approving the request", () => {
    expect(formSource).toContain('if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") {');
    expect(formSource).toContain("<form id={formId} action={approveAction} onKeyDown={blockEnterSubmit}");
  });

  // An approval note shows up in the ticket's activity, which the requester reads.
  it("says who can read the note and when it is required", () => {
    expect(formSource).toContain("The requester can read this. Required to reject, optional to approve.");
    expect(formSource).toContain('aria-describedby="note-hint"');
  });

  it("sends the reject button to the reject action", () => {
    expect(formSource).toContain('submitter?.dataset.decision === "reject" ? rejectAction : approveAction');
    expect(formSource.match(/data-decision="reject"/g)).toHaveLength(1);
  });
});

describe("forms that can be refused", () => {
  // React resets a form after its action, errors included. These keep what was typed.
  it.each([
    ["review decision", formSource],
    ["duplicate", duplicateFormSource],
    ["ticket update", ticketFormSource],
  ])("keeps the %s form's input and ignores a second submit", (_name, formCode) => {
    expect(formCode).toContain("onSubmit={handleSubmit}");
    expect(formCode).toContain("event.preventDefault();");
    expect(formCode).toContain("startTransition(() =>");
    expect(formCode).toMatch(/if \((pending|approvePending)[^)]*\) return;/);
  });

  // Without the remount, a refresh would pair stale fields with the newest version.
  it("ties the ticket form's fields to the version they were rendered from", () => {
    expect(ticketPageSource).toContain("key={ticket.updatedAt}");
    expect(ticketPageSource).toContain("updatedAt={ticket.updatedAt}");
    expect(ticketFormSource).toContain('name="expectedUpdatedAt" value={updatedAt}');
  });
});

describe("marking a duplicate", () => {
  it("is offered only while the request is undecided", () => {
    expect(reviewPageSource).toContain(") : (\n            <DuplicateReviewForm requestId={request.id} triageId={triage.id} suggestions={similarTickets}");
  });

  it("selects nothing by default and asks before linking", () => {
    expect(duplicateFormSource).toContain("useState<GlobalSearchTicket | null>(null)");
    expect(duplicateFormSource).toContain("disabled={!selected}");
    expect(duplicateFormSource).toContain("window.confirm(`Mark this request as a duplicate of ${selected.id}? This cannot be undone.`)");
  });

  it("searches on the server instead of receiving every ticket", () => {
    expect(duplicateFormSource).toContain("searchWorkspaceAction(term)");
    expect(reviewPageSource).not.toContain("listTickets");
  });
});

describe("request status page", () => {
  it("has its own message for every status", () => {
    for (const title of ["Thanks, it's in the queue", "More information needed", "Request approved", "Request rejected", "Already being tracked"]) {
      expect(confirmPageSource).toContain(`title: "${title}"`);
    }
    expect(confirmPageSource).toContain("STATUS_VIEW[request.status]");
    expect(confirmPageSource).toContain("{title}</h1>");
  });

  it("shows the reason for a rejection, including ones from before reasons were saved", () => {
    expect(confirmPageSource).toContain('{request.decisionNote ?? "No reason was recorded for this request."}');
  });
});

describe("request list on a phone", () => {
  // The sideways-scrolling table hid the status, which is what the page is for.
  it("stacks its rows instead of using the scrolling table", () => {
    const listCode = source("../app/requests/page.tsx");
    expect(listCode).not.toContain("table-scroll");
    expect(listCode).toContain("data-row grid-cols-1");
  });
});

describe("decisions after a priority change", () => {
  // Without the key, a refresh would pair the old priority field with the new triage id
  // and get an outdated decision past the check.
  it("ties both decision forms to the triage they show", () => {
    expect(reviewPageSource).toContain("<ReviewDecisionForm key={triage.id}");
    expect(reviewPageSource).toContain('name="triageId" value={triage.id}');
    expect(duplicateFormSource).toContain('name="triageId" value={triageId}');
  });
});

describe("honest triage labels", () => {
  const pages = ["../app/review/page.tsx", "../app/review/[id]/page.tsx", "../app/submit/confirm/page.tsx", "../app/tickets/[id]/page.tsx"];

  it("labels a draft written by keyword rules everywhere it appears", () => {
    for (const page of pages) expect(source(page)).toMatch(/=== "rules"/);
    expect(reviewPageSource).toContain("The AI was unavailable, so keyword rules wrote this draft.");
  });

  // A safety rule can replace the reasoning on an AI draft, and a reply can raise it.
  it("does not credit the AI with the reasoning", () => {
    expect(reviewPageSource).toContain('<div className="label">Reasoning</div>');
  });

  // The score was made from record ids. It looked like a real signal and was not one.
  it("shows no confidence score in the app or the marketing previews", () => {
    for (const file of [...pages, "../app/page.tsx", "../components/auth-layout.tsx", "../components/dashboard-view.tsx"]) {
      expect(source(file)).not.toMatch(/confidence/i);
    }
  });

  it("matches the README to what the AI is sent", () => {
    expect(source("../README.md")).toContain("The app does not send it attachments, the contact name field, the requester's account details, replies, or other tickets.");
    expect(source("../app/actions.ts")).toContain("await runTriage({ ...input, departments })");
  });

  // Request text goes to Groq, so a promise never to share data was false.
  it("says on the sign-in and sign-up pages where request text goes", () => {
    const authLayout = source("../components/auth-layout.tsx");
    expect(authLayout).toContain("Request text is sent to our AI provider for triage.");
    expect(authLayout).not.toMatch(/never share/i);
  });

  it("shows the urgency note on tickets and a date in the queue", () => {
    expect(ticketPageSource).toContain("{ticket.urgencyNote}");
    expect(source("../app/review/page.tsx")).toContain("{formatDate(request.createdAt)} · {relativeTime(request.createdAt)}");
  });
});

describe("message security", () => {
  const schemaSql = source("../supabase/schema.sql");

  it("locks the request, and keeps the function and table away from browser roles", () => {
    const body = schemaSql.slice(schemaSql.indexOf("create or replace function post_request_message("), schemaSql.indexOf("create or replace function check_rate_limit("));
    expect(body).toContain("for update;");
    expect(body).toContain("security invoker");
    expect(body).toContain("from public, anon, authenticated;");
    expect(schemaSql).toContain("grant select on table request_messages to authenticated;");
    expect(schemaSql).not.toContain("create policy request_messages_insert");
  });

  it("renders messages as text and says who can read them", () => {
    const formCode = source("../components/request-reply-form.tsx");
    expect(source("../components/request-conversation.tsx")).not.toContain("dangerouslySetInnerHTML");
    expect(formCode).toContain("The requester and workspace admins can read this.");
    // The draft clears only after a send that worked.
    expect(formCode).toContain("if (result.error) setError(result.error);\n      else setBody(\"\");");
  });
});

describe("decision note column", () => {
  it("is added to existing databases and copied into demo workspaces", () => {
    const schemaSql = source("../supabase/schema.sql");
    expect(schemaSql).toContain("alter table requests add column if not exists decision_note text not null default '';");
    expect(schemaSql).toContain("r.decision_note, r.created_at, r.reviewed_at");
  });
});
