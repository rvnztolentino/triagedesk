"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, Search } from "lucide-react";
import { markDuplicateAction, searchWorkspaceAction } from "@/app/actions";
import { SubmitButton } from "@/components/submit-button";
import type { ActionState } from "@/lib/errors";
import { sentenceCase } from "@/lib/format";
import type { GlobalSearchTicket } from "@/lib/schema";
import { cn } from "@/lib/utils";

const initialState: ActionState = {};
const SEARCH_DEBOUNCE_MS = 250;
const MIN_TERM_LENGTH = 2;

type SearchResult = { term: string; tickets: GlobalSearchTicket[]; error?: string };

// Closes a request as a duplicate of an existing ticket. It starts from the similar
// tickets the page already loaded and searches the server for anything else, so the
// workspace's full ticket list is never sent to the browser. Nothing is selected until
// the admin picks a ticket, because a wrong link cannot be undone.
export function DuplicateReviewForm({
  requestId,
  triageId,
  suggestions,
  workspaceSlug,
}: {
  requestId: string;
  triageId: string;
  suggestions: GlobalSearchTicket[];
  workspaceSlug?: string;
}) {
  const [state, formAction, pending] = useActionState(markDuplicateAction, initialState);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult>({ term: "", tickets: [] });
  const [selected, setSelected] = useState<GlobalSearchTicket | null>(null);

  const term = query.trim();
  const searching = term.length >= MIN_TERM_LENGTH;
  const loading = searching && result.term !== term;
  const options = searching ? result.tickets : suggestions;

  useEffect(() => {
    if (!searching) return;
    // Set on cleanup so a slow response cannot replace a newer search's results.
    let stale = false;
    const timer = window.setTimeout(async () => {
      const next = await searchWorkspaceAction(term).catch(() => ({ tickets: [], error: "Search is unavailable right now." }));
      if (!stale) setResult({ term, ...next });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [term, searching]);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !selected) return;
    if (!window.confirm(`Mark this request as a duplicate of ${selected.id}? This cannot be undone.`)) return;
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  let message: string | undefined;
  if (loading) message = "Searching...";
  else if (searching && result.error) message = result.error;
  else if (options.length === 0) message = searching ? "No matching tickets." : "No similar tickets found. Search to find one.";

  return (
    <form action={formAction} onSubmit={handleSubmit} className="card" style={{ marginTop: 16 }}>
      {workspaceSlug ? <input type="hidden" name="workspaceSlug" value={workspaceSlug} /> : null}
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="triageId" value={triageId} />
      <input type="hidden" name="duplicateOfTicketId" value={selected?.id ?? ""} />

      <div className="panel-head">
        <div className="section-title">Already a ticket?</div>
      </div>
      <div className="card-pad stack" style={{ gap: 14 }}>
        <p className="muted" style={{ fontSize: 13 }}>Link this request to an existing ticket instead of creating a new one.</p>

        <div className="relative">
          <label htmlFor="duplicate-search" className="sr-only">Search existing tickets</label>
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input
            id="duplicate-search"
            type="search"
            value={query}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            // Enter in the search box must never submit the decision.
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            placeholder="Search by ID, title, description, or location"
            className="input pl-9"
          />
        </div>

        <div className="max-h-72 overflow-auto rounded-[var(--radius-control)] border border-border divide-y divide-border">
          {message ? (
            <p role="status" className="p-4 text-sm text-muted">{message}</p>
          ) : (
            options.map((ticket) => (
              <button
                key={ticket.id}
                type="button"
                aria-pressed={selected?.id === ticket.id}
                onClick={() => setSelected(ticket)}
                className={cn(
                  "flex w-full items-center gap-3 p-3 text-left transition-colors",
                  selected?.id === ticket.id ? "bg-accent-soft" : "hover:bg-surface-hover",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="mono faint" style={{ fontSize: 11.5 }}>{ticket.id} · {sentenceCase(ticket.status)}</span>
                  <span className="block truncate text-sm font-medium text-fg">{ticket.title}</span>
                </span>
                {selected?.id === ticket.id ? <Check size={16} className="shrink-0 text-fg" aria-hidden="true" /> : null}
              </button>
            ))
          )}
        </div>

        {state.error ? (
          <div role="alert" className="st-danger rounded-[var(--radius-control)] border px-4 py-3 text-sm flex items-start gap-2">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <p><span className="font-semibold">Couldn&apos;t save.</span> {state.error}</p>
          </div>
        ) : null}

        <div className="between wrap" style={{ gap: 12 }}>
          <span className="muted" style={{ minWidth: 0, fontSize: 13, overflowWrap: "anywhere" }} aria-live="polite">
            {selected ? `Selected: ${selected.id}, ${selected.title}` : "No ticket selected"}
          </span>
          <SubmitButton pending={pending} disabled={!selected} pendingText="Marking duplicate..." className="btn--neutral btn--sm w-auto">
            <Copy size={15} /> Mark as duplicate
          </SubmitButton>
        </div>
      </div>
    </form>
  );
}
