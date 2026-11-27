import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Clock,
  History,
  Inbox,
  ListChecks,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
} from "lucide-react";
import { BrandIcon } from "@/components/brand-icon";
import { DashboardView } from "@/components/dashboard-view";
import { HomeHeader } from "@/components/home-header";
import { ScrollReveal } from "@/components/scroll-reveal";
import { TryDemoButton } from "@/components/try-demo-button";
import { getCurrentUser } from "@/lib/auth";
import { isDemoEnabled } from "@/lib/demo";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const X_POST_URL = "https://x.com/rvnztolentino/status/2078347943812411560";

function XIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z" />
    </svg>
  );
}

// Re-exported so `@/app/page` importers (workspace-scoped dashboard route) keep working.
export { DashboardView };

const workflowSteps = [
  {
    icon: Inbox,
    step: "01",
    title: "Submit request",
    desc: "Staff describe the issue, where it is, and how urgent it is. Attachments are optional.",
  },
  {
    icon: Sparkles,
    step: "02",
    title: "AI triages",
    desc: "AI drafts a category, priority, department, and summary, and explains why it chose them.",
  },
  {
    icon: ShieldCheck,
    step: "03",
    title: "Admin reviews",
    desc: "An admin fixes anything the AI got wrong, then approves, rejects, or marks it a duplicate.",
  },
  {
    icon: Ticket,
    step: "04",
    title: "Track resolution",
    desc: "Approval opens a ticket. Every note, status change, and assignment is recorded.",
  },
];

const highlights = [
  { icon: Sparkles, title: "AI-assisted triage", desc: "Suggested category, priority, and action notes on every request." },
  { icon: Building2, title: "Workspace-scoped data", desc: "Each workspace is isolated, so staff only see their own requests." },
  { icon: Users, title: "Roles and permissions", desc: "Requester, admin, and owner, each with clear boundaries." },
  { icon: ListChecks, title: "Review queue", desc: "One place for admins to approve, edit, or reject AI suggestions." },
  { icon: Ticket, title: "Ticket lifecycle", desc: "New, in progress, blocked, or resolved, with owners and timestamps." },
  { icon: History, title: "Activity history", desc: "A clear trail of who did what, when, and why." },
];

function StartNowLink({ className = "" }: { className?: string }) {
  return (
    <Link href="/signup?next=/onboarding" className={cn("btn btn--primary btn--lg", className)}>
      Start now
      <ArrowRight className="h-4 w-4" />
    </Link>
  );
}

function SignInLink({ className = "" }: { className?: string }) {
  return (
    <Link href="/login" className={cn("btn btn--neutral btn--lg", className)}>
      Sign in
    </Link>
  );
}

// The hero's secondary action. Its audience is entirely logged out, so the demo
// earns the slot there. With the demo switched off it falls back to the sign-in
// link rather than showing a button that can only fail.
function HeroDemoCta({ demoEnabled }: { demoEnabled: boolean }) {
  if (!demoEnabled) return <SignInLink className="w-full sm:w-auto" />;

  return <TryDemoButton className="w-full sm:w-auto" buttonClassName="btn--neutral btn--lg btn--block" />;
}

function SectionHead({ title, sub, center = false }: { title: string; sub?: string; center?: boolean }) {
  return (
    <div data-reveal className={cn("max-w-2xl", center && "mx-auto text-center")}>
      <h2 className="text-balance text-3xl font-semibold tracking-tight text-fg sm:text-4xl" style={{ letterSpacing: "-0.03em" }}>
        {title}
      </h2>
      {sub ? <p className={cn("muted mt-4 max-w-xl text-pretty", center && "mx-auto")} style={{ fontSize: 15 }}>{sub}</p> : null}
    </div>
  );
}

// A product frame styled as a macOS window: close, minimize, and zoom controls,
// then the screen name in the title bar, with the real UI below. The controls
// are decorative, so they are hidden from assistive tech.
function PreviewWindow({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface", className)} style={{ boxShadow: "var(--shadow-md)" }}>
      <div className="flex items-center gap-3 border-b border-border bg-surface-2 px-4 py-2.5">
        <div className="flex gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </div>
        <span className="text-xs font-medium text-muted">{title}</span>
      </div>
      {children}
    </div>
  );
}

// The request → AI suggestion → review-outcome flow shown beside the hero copy.
function HeroTriageFlow() {
  return (
    <div className="space-y-3">
      <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4">
        <div className="flex items-center gap-2 text-xs text-muted">
          <Inbox className="h-3.5 w-3.5" /> <span className="mono">REQ-1003</span> · Nurse Station
        </div>
        <p className="mt-2 text-sm text-fg">&quot;Aircon in Recovery Room 304 is leaking again. Floor is wet near the outlet.&quot;</p>
      </div>

      <div className="flex justify-center text-faint">
        <ArrowRight className="h-4 w-4 rotate-90" />
      </div>

      <div className="rounded-[var(--radius-card)] border border-accent-border bg-accent-soft p-4">
        <div className="flex items-center gap-2 text-xs text-accent-text">
          <Sparkles className="h-3.5 w-3.5" /> AI suggestion
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <span className="badge" data-hue="neutral">Maintenance</span>
          <span className="badge" data-hue="warn">
            <AlertTriangle className="h-3 w-3" />
            High priority
          </span>
        </div>
        <p className="mt-2 text-sm text-fg">
          Summary: recurring AC leak in Recovery Room 304. The wet floor is a slip hazard.
        </p>
      </div>

      <div className="flex justify-center text-faint">
        <ArrowRight className="h-4 w-4 rotate-90" />
      </div>

      <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4">
        <div className="flex items-center gap-2 text-xs text-muted">
          <Ticket className="h-3.5 w-3.5" /> Review outcome
        </div>
        <p className="mt-2 text-sm text-fg">Approve into a new ticket, reject, or mark it a duplicate of TRG-1038.</p>
        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" /> Activity history
          </span>
          <span>Notes and status changes are logged</span>
        </div>
      </div>
    </div>
  );
}

// A small, realistic product preview for each "How it works" step. Every
// window shares the same title bar and a fixed body height so the four stack
// up aligned.
const stepWindows: Record<string, { title: string; body: React.ReactNode }> = {
  "01": {
    title: "New request",
    body: (
      <>
        <div className="label mb-2">Describe the issue</div>
        <div className="rounded-[var(--radius-control)] border border-border bg-bg p-3 text-sm text-fg">
          &ldquo;The AC in room 204 is leaking water all over the floor.&rdquo;
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="chip">Room 204</span>
          <span className="chip">Mira H.</span>
        </div>
      </>
    ),
  },
  "02": {
    title: "AI triage",
    body: (
      <>
        <div className="mb-2 flex items-center gap-2 text-xs text-accent-text">
          <Sparkles className="h-3.5 w-3.5" /> Confidence <span className="tabular-nums font-semibold" style={{ color: "var(--done)" }}>91%</span>
        </div>
        <div className="text-sm font-medium text-fg">AC leaking - Room 204</div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <span className="badge" data-hue="warn">High</span>
          <span className="chip">Facilities</span>
        </div>
        <div className="ai-reason mt-3" style={{ fontSize: 12 }}>
          Matched &ldquo;ac, leak, water&rdquo; → Facilities. &ldquo;leaking&rdquo; raises priority to high.
        </div>
      </>
    ),
  },
  "03": {
    title: "Review",
    body: (
      <>
        <div className="label mb-2">Suggested title</div>
        <div className="rounded-[var(--radius-control)] border border-border bg-bg px-3 py-2 text-sm text-fg">
          AC leaking - Room 204
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="btn btn--primary btn--sm"><CheckCircle2 className="h-3.5 w-3.5" /> Approve</span>
          <span className="btn btn--sm">Edit</span>
          <span className="btn btn--sm">Reject</span>
        </div>
      </>
    ),
  },
  "04": {
    title: "Ticket",
    body: (
      <>
        <div className="mb-2 flex items-center justify-between">
          <span className="font-mono text-xs text-muted">TRG-1041</span>
          <span className="badge" data-hue="neutral">In progress</span>
        </div>
        <div className="text-sm font-medium text-fg">AC leaking - Room 204</div>
        <div className="mt-3 space-y-1.5 text-xs text-muted">
          <div className="flex items-center justify-between"><span>Facilities</span><span className="inline-flex items-center gap-1.5" data-hue="warn"><span className="hue-dot" />High priority</span></div>
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> Updated 2m ago</span>
            <span>Note added</span>
          </div>
        </div>
      </>
    ),
  },
};

function StepWindow({ step }: { step: string }) {
  const win = stepWindows[step];
  return (
    <PreviewWindow title={win.title}>
      <div className="p-4" style={{ minHeight: 156 }}>{win.body}</div>
    </PreviewWindow>
  );
}

function SignedOutLandingPage({ demoEnabled }: { demoEnabled: boolean }) {
  return (
    <div className="min-h-screen bg-bg text-fg">
      {/* Without JS nothing flips `data-reveal`, so unhide everything up front.
          The hero is deliberately untagged: it is on screen at first paint. */}
      <noscript>
        <style>{`[data-reveal]{opacity:1;transform:none}`}</style>
      </noscript>
      <ScrollReveal />
      <HomeHeader />

      <main>
        <section className="border-b border-border">
          <div className="mx-auto flex min-h-screen max-w-6xl items-center px-5 pt-28 pb-16">
            <div className="grid w-full grid-cols-1 gap-12 lg:grid-cols-2 lg:items-center lg:gap-16">
              <div>
                <a
                  href={X_POST_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="chip transition-opacity hover:opacity-80"
                  aria-label="Read the announcement on X"
                >
                  <XIcon className="h-3.5 w-3.5 text-fg" />
                  Read the launch post
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
                <h1 className="mt-5 text-balance text-4xl font-semibold tracking-tight text-fg sm:text-5xl">
                  Turn messy internal requests into <span className="text-accent-text">review-ready tickets</span>
                </h1>
                <p className="mt-5 max-w-xl text-base leading-7 text-muted sm:text-lg">
                  AI reads every staff request and suggests a category, priority, and next action. An admin reviews it before
                  anything becomes a tracked ticket.
                </p>

                <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                  <StartNowLink className="w-full sm:w-auto" />
                  <HeroDemoCta demoEnabled={demoEnabled} />
                </div>

                <p className="mt-6 flex items-center gap-2 text-sm text-muted">
                  <BadgeCheck className="h-4 w-4 shrink-0" style={{ color: "var(--done)" }} aria-hidden="true" />
                  No ticket is created without admin approval.
                </p>
              </div>

              <HeroTriageFlow />
            </div>
          </div>
        </section>

        <section id="workflow" className="border-b border-border">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <SectionHead
              center
              title="How a request becomes a ticket"
              sub="Four steps take a plain text message to a tracked, resolved ticket."
            />

            <div className="mt-14 space-y-14">
              {workflowSteps.map(({ icon: Icon, step, title, desc }) => (
                <div
                  key={step}
                  data-reveal
                  className="grid grid-cols-1 items-center gap-6 lg:grid-cols-2 lg:gap-16"
                >
                  <div className="max-w-md">
                    <div className="flex items-center gap-2 text-sm font-medium text-muted">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span className="tabular-nums">Step {Number(step)}</span>
                    </div>
                    <h3 className="text-fg" style={{ fontSize: 20, marginTop: 10, fontWeight: 600, letterSpacing: "-0.02em" }}>{title}</h3>
                    <p className="muted text-pretty" style={{ marginTop: 8, fontSize: 15 }}>{desc}</p>
                  </div>
                  <StepWindow step={step} />
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="highlights" className="border-b border-border">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <SectionHead title="What every workspace includes" />

            {/* Grouped by spacing and a hairline, not boxed cards. --i staggers
                across the row, not the whole grid: an item in a later row
                reveals on its own scroll, so a running index would only make it lag. */}
            <div className="mt-12 grid grid-cols-1 gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {highlights.map(({ icon: Icon, title, desc }, i) => (
                <div
                  key={title}
                  data-reveal
                  style={{ "--i": i % 3 } as React.CSSProperties}
                  className="border-t border-border pt-5"
                >
                  <Icon className="h-[18px] w-[18px] text-muted" aria-hidden="true" />
                  <h3 className="text-fg" style={{ fontSize: 15.5, marginTop: 14, fontWeight: 600 }}>{title}</h3>
                  <p className="muted text-pretty" style={{ marginTop: 6, fontSize: 14 }}>{desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="border-b border-border">
          <div data-reveal className="mx-auto max-w-4xl px-5 py-24 text-center">
            <h2 className="text-balance text-3xl font-semibold tracking-tight text-fg sm:text-4xl">Bring order to your internal requests</h2>
            <p className="mx-auto mt-3 max-w-xl text-muted">
              Start in minutes. Every AI suggestion waits for a human to approve it.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <StartNowLink className="w-full sm:w-auto" />
              <SignInLink className="w-full sm:w-auto" />
            </div>
          </div>
        </section>
      </main>

      <footer>
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-8 text-xs text-muted sm:flex-row">
          <div className="flex items-center gap-2">
            <BrandIcon size={26} className="rounded-md" />
            <span>TriageDesk</span>
          </div>
          <span>© {new Date().getFullYear()} TriageDesk. All rights reserved.</span>
        </div>
      </footer>
    </div>
  );
}

export default async function Dashboard() {
  const currentUser = await getCurrentUser();
  // Env read only. The boolean is all that reaches the client, never the secret.
  if (!currentUser) return <SignedOutLandingPage demoEnabled={isDemoEnabled()} />;
  return <DashboardView />;
}
