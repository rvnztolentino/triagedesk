"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, CircleHelp, Send } from "lucide-react";
import { postRequestMessageAction } from "@/app/actions";
import { CharCounter } from "@/components/char-limited-textarea";
import { SubmitButton } from "@/components/submit-button";

const MAX_LENGTH = 2000;

export function RequestReplyForm({
  requestId,
  workspaceSlug,
  canAskForInfo,
}: {
  requestId: string;
  workspaceSlug?: string;
  canAskForInfo: boolean;
}) {
  // Controlled, so the draft survives a failed send and a page refresh that brings in
  // someone else's message. It clears only once this message is saved.
  const [body, setBody] = useState("");
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [pending, startTransition] = useTransition();
  const empty = body.trim().length === 0;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || empty) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const askForInfo = submitter?.dataset.ask === "true";
    const formData = new FormData(event.currentTarget);
    formData.set("askForInfo", String(askForInfo));
    setAsking(askForInfo);
    setError(undefined);
    startTransition(async () => {
      const result = await postRequestMessageAction(formData).catch(() => ({
        error: "We couldn't confirm that your message was sent. Reload the page to check before sending it again.",
      }));
      if (result.error) setError(result.error);
      else setBody("");
    });
  }

  return (
    <form onSubmit={handleSubmit} className="stack" style={{ gap: 12 }}>
      {workspaceSlug ? <input type="hidden" name="workspaceSlug" value={workspaceSlug} /> : null}
      <input type="hidden" name="requestId" value={requestId} />

      <div className="field">
        <label htmlFor="message-body" className="label">Message</label>
        <textarea
          id="message-body"
          name="body"
          value={body}
          readOnly={pending}
          maxLength={MAX_LENGTH}
          rows={3}
          onChange={(event) => setBody(event.target.value)}
          className="textarea"
          aria-describedby="message-hint"
        />
        <CharCounter length={body.length} max={MAX_LENGTH} />
        <p id="message-hint" className="field-hint">
          The requester and workspace admins can read this.
          {canAskForInfo ? " Asking for info takes the request out of the queue until the requester replies." : ""}
        </p>
      </div>

      {error ? (
        <div role="alert" className="st-danger rounded-[var(--radius-control)] border px-4 py-3 text-sm flex items-start gap-2">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <p><span className="font-semibold">Couldn&apos;t send.</span> {error}</p>
        </div>
      ) : null}

      <div className="cluster wrap" style={{ gap: 8, justifyContent: "flex-end" }}>
        {canAskForInfo ? (
          <SubmitButton data-ask="true" pending={pending && asking} disabled={pending || empty} pendingText="Asking..." className="btn--neutral btn--sm w-auto">
            <CircleHelp size={15} /> Ask for info
          </SubmitButton>
        ) : null}
        <SubmitButton pending={pending && !asking} disabled={pending || empty} pendingText="Sending..." className="btn--sm w-auto">
          <Send size={15} /> Send reply
        </SubmitButton>
      </div>
    </form>
  );
}
