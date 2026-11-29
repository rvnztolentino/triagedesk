"use client";

import { startTransition, useActionState } from "react";
import { AlertTriangle, MessageSquare } from "lucide-react";
import { updateTicketAction } from "@/app/actions";
import { CharLimitedTextarea } from "@/components/char-limited-textarea";
import { SubmitButton } from "@/components/submit-button";
import { sentenceCase } from "@/lib/format";
import { priorities, ticketStatuses, type DepartmentRecord, type Priority } from "@/lib/schema";
import type { ActionState } from "@/lib/errors";

const initialState: ActionState = {};

// Render this with `key={updatedAt}`. The fields are uncontrolled, so without a remount
// a refresh would pair old field values with the new version and defeat the check that
// stops one admin overwriting another. The remount also clears the note after a save.
export function TicketUpdateForm({
  workspaceSlug,
  ticketId,
  updatedAt,
  status,
  priority,
  department,
  assigneeUserId,
  resolutionNotes,
  departments,
  assignees,
}: {
  workspaceSlug?: string;
  ticketId: string;
  updatedAt: string;
  status: string;
  priority: Priority;
  department: string;
  assigneeUserId: string;
  resolutionNotes: string;
  departments: DepartmentRecord[];
  assignees: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(updateTicketAction, initialState);

  // React resets a form after its action runs, even when the action returns an error.
  // Submitting through a transition keeps what the admin typed if the save is refused.
  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  return (
    <form action={formAction} onSubmit={handleSubmit} className="space-y-5">
      {state.error ? (
        <div role="alert" className="st-danger rounded-[var(--radius-control)] border px-4 py-3 text-sm flex items-start gap-2">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <p><span className="font-semibold">Couldn&apos;t save.</span> {state.error}</p>
        </div>
      ) : null}
      <fieldset className="space-y-5">
        {workspaceSlug ? <input type="hidden" name="workspaceSlug" value={workspaceSlug} /> : null}
        <input type="hidden" name="ticketId" value={ticketId} />
        <input type="hidden" name="expectedUpdatedAt" value={updatedAt} />
        <h3 className="section-title mb-2 flex items-center gap-2">
          <MessageSquare size={18} className="text-muted" /> Update ticket
        </h3>

        {/* Side by side on a phone, where the form spans the screen; stacked in the
            narrow desktop column so a value like "In progress" never truncates. */}
        <div className="grid grid-cols-2 md:grid-cols-1 gap-4">
          <div className="field">
            <label htmlFor="status" className="label">Status</label>
            <select id="status" name="status" defaultValue={status} className="select">
              {ticketStatuses.map((value) => (
                <option key={value} value={value}>{sentenceCase(value)}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="priority" className="label">Priority</label>
            <select id="priority" name="priority" defaultValue={priority} className="select">
              {priorities.map((value) => (
                <option key={value} value={value}>{sentenceCase(value)}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor="department" className="label">Department</label>
          <select id="department" name="department" defaultValue={department} className="select">
            {departments.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="assigneeUserId" className="label">Assignee</label>
          <select id="assigneeUserId" name="assigneeUserId" defaultValue={assigneeUserId} className="select">
            <option value="">Unassigned</option>
            {assignees.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="resolutionNotes" className="label">Resolution notes</label>
          <CharLimitedTextarea id="resolutionNotes" name="resolutionNotes" defaultValue={resolutionNotes} max={4000} rows={3} className="textarea" />
        </div>

        <div className="field">
          <label htmlFor="note" className="label">Internal note</label>
          <CharLimitedTextarea id="note" name="note" max={2000} rows={2} placeholder="Add a note or update" className="textarea" />
        </div>

        <div className="flex justify-end">
          <SubmitButton pending={pending} pendingText="Saving..." className="btn--sm w-auto">
            Save update
          </SubmitButton>
        </div>
      </fieldset>
    </form>
  );
}
