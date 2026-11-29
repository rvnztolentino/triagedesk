import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  History,
  Inbox,
  Plus,
  Ticket,
  UserCheck,
  UserX,
  type LucideIcon,
} from "lucide-react";
import { requireWorkspaceAdminContext } from "@/lib/auth";
import { sentenceCase } from "@/lib/format";
import { priorityHue, type Hue } from "@/lib/hues";
import { getDashboardData, listDepartments } from "@/lib/store";
import { AGING_TICKET_DAYS } from "@/lib/schema";
import { ticketListHref } from "@/lib/ticket-links";
import { scopedWorkspaceHref } from "@/lib/workspace-routing";
import { listTicketAssignees } from "@/lib/workspaces";

function setupRequirementLabel(value: string) {
  const labels: Record<string, string> = {
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "auth publishable key",
    CLERK_SECRET_KEY: "auth secret key",
    NEXT_PUBLIC_SUPABASE_URL: "database URL",
    SUPABASE_SERVICE_ROLE_KEY: "server database key",
    SEED_ADMIN_EMAIL: "seed owner email",
    GROQ_API_KEY: "AI service key",
    "AI_PROVIDER=groq": "AI triage provider",
  };
  return labels[value] ?? value;
}

// Smooth SVG area + line resolution-trend chart (pure, server-rendered). Drawn
// in the "done" hue because it counts resolved tickets.
function TrendChart({ points, labels }: { points: number[]; labels: string[] }) {
  const w = 320;
  const h = 92;
  const pad = 6;
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const range = max - min || 1;
  const step = points.length > 1 ? (w - pad * 2) / (points.length - 1) : 0;
  const xy = points.map((p, i) => {
    const x = pad + i * step;
    const y = pad + (1 - (p - min) / range) * (h - pad * 2);
    return [x, y] as const;
  });
  const line = xy.map(([x, y], i) => (i === 0 ? `M${x},${y}` : `L${x},${y}`)).join(" ");
  const area = xy.length ? `${line} L${xy[xy.length - 1][0]},${h - pad} L${xy[0][0]},${h - pad} Z` : "";

  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="dash-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--done)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--done)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {area ? <path d={area} fill="url(#dash-trend-fill)" /> : null}
        <path d={line} fill="none" stroke="var(--done)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {xy.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={i === xy.length - 1 ? 3.4 : 0} fill="var(--done)" />
        ))}
      </svg>
      <div className="between" style={{ marginTop: 6, gap: 2 }}>
        {labels.map((l, i) => (
          <span key={i} style={{ fontSize: 10.5, color: "var(--faint)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}

// Segmented horizontal bar for priority distribution.
function StackBar({ segments }: { segments: { value: number; hue: Hue; label: string }[] }) {
  const total = segments.reduce((sum, seg) => sum + seg.value, 0) || 1;
  return (
    <div>
      <div style={{ display: "flex", gap: 2, height: 8, borderRadius: 999, overflow: "hidden", background: "var(--neutral-soft)" }}>
        {segments.filter((seg) => seg.value > 0).map((seg) => (
          <div
            key={seg.label}
            title={`${seg.label}: ${seg.value}`}
            style={{ width: `${(seg.value / total) * 100}%`, background: `var(--${seg.hue})` }}
          />
        ))}
      </div>
      <div className="cluster wrap" style={{ gap: 14, marginTop: 12 }}>
        {segments.map((seg) => (
          <span key={seg.label} className="cluster" style={{ gap: 6, fontSize: 12.5 }}>
            <span className="hue-dot" data-hue={seg.hue} />
            <span className="muted">{seg.label}</span>
            <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
              {seg.value}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

// Department workload counts active tickets, which is open work: the info hue.
function HBar({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="dist-row">
      <span className="dist-label">{label}</span>
      <span className="bar-track">
        <span className="bar-fill app-grow-x" style={{ width: `${pct}%`, background: "var(--info)" }} />
      </span>
      <span className="dist-count">{value}</span>
    </div>
  );
}

function QuickLink({ href, icon: Icon, label, badge }: { href: string; icon: LucideIcon; label: string; badge?: number }) {
  return (
    <Link href={href} className="btn btn--block" style={{ justifyContent: "flex-start", gap: 11 }}>
      <Icon size={16} className="muted" />
      <span className="grow" style={{ textAlign: "left", fontWeight: 550 }}>
        {label}
      </span>
      {badge ? (
        <span className="badge" data-hue="warn">
          {badge}
        </span>
      ) : (
        <ChevronRight size={15} className="faint" />
      )}
    </Link>
  );
}

export async function DashboardView({ workspaceSlug }: { workspaceSlug?: string } = {}) {
  const { workspace, user } = await requireWorkspaceAdminContext(workspaceSlug);
  const href = (path: string) => scopedWorkspaceHref(workspaceSlug, path);
  // Departments resolve display names ("IT", not "It"); fetched alongside the
  // dashboard so the page waits on the slower of the two, not both in turn.
  const [data, departments] = await Promise.all([
    getDashboardData(workspace.id, {
      userId: user.id,
      assigneeIds: listTicketAssignees(workspace.id, user.id).then((assignees) => assignees.map((member) => member.id)),
    }),
    listDepartments(workspace.id),
  ]);
  // Each ticket card opens exactly the tickets it counts. They are all active ones.
  const list = (filters: Parameters<typeof ticketListHref>[1]) => ticketListHref(workspaceSlug, { filter: "active", ...filters });
  const departmentName = (id: string) => departments.find((d) => d.id === id)?.name ?? sentenceCase(id);
  const { counts, recentActivity, featuredReview, priorityDistribution, departmentWorkload, resolutionTrend } = data;
  const featured = featuredReview;
  const setupMissing = data.setupRequired ?? [];
  const isSetupRequired = setupMissing.length > 0;
  const setupMissingLabels = setupMissing.map(setupRequirementLabel);
  const departmentMax = Math.max(1, ...departmentWorkload.map((item) => item.count));
  const trendTotal = resolutionTrend.reduce((sum, item) => sum + item.resolved, 0);
  const activeDepartments = departmentWorkload.filter((item) => item.count > 0);

  const metrics = [
    // Each hue matches the same meaning elsewhere: amber waits on someone,
    // red is urgent, blue is open work, violet is in someone's hands.
    { label: "Pending triage", value: counts.newRequests, icon: Inbox, to: href("/review"), hue: "warn" },
    { label: "Open tickets", value: counts.openTickets, icon: Ticket, to: list({}), hue: "info" },
    { label: "High or critical", value: counts.urgent, icon: AlertTriangle, to: list({ priority: "urgent", sort: "priority" }), hue: "danger" },
    { label: "Unassigned", value: counts.unassigned, icon: UserX, to: list({ assignee: "unassigned", sort: "priority" }), hue: "warn" },
    { label: `Over ${AGING_TICKET_DAYS} days old`, value: counts.aging, icon: History, to: list({ age: "aging", sort: "oldest" }), hue: "neutral" },
    { label: "Assigned to me", value: counts.assignedToViewer, icon: UserCheck, to: list({ assignee: "me", sort: "priority" }), hue: "active" },
  ] as const satisfies readonly { label?: string; title?: string; hue: Hue; [key: string]: unknown }[];

  const workflow = [
    { icon: Inbox, title: "Pending triage", desc: "Requests awaiting review", value: counts.newRequests, hue: "warn" },
    { icon: Ticket, title: "Open tickets", desc: "Approved and in progress", value: counts.openTickets, hue: "info" },
    { icon: CheckCircle2, title: "Resolved", desc: "Closed and done", value: counts.resolved, hue: "done" },
  ] as const satisfies readonly { label?: string; title?: string; hue: Hue; [key: string]: unknown }[];

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-4">
      <div className="page-head between wrap" style={{ gap: 14 }}>
        <div>
          <h1 className="page-title">
            {workspace.name}
          </h1>
          <p className="page-sub">Requests waiting on review, open tickets, and what changed recently.</p>
        </div>
        <Link href={href("/submit")} className="btn btn--primary">
          <Plus size={16} /> New request
        </Link>
      </div>

      {isSetupRequired ? (
        <div className="banner" style={{ alignItems: "flex-start" }}>
          <AlertTriangle size={16} className="shrink-0" style={{ marginTop: 2 }} />
          <div className="grow">
            <div style={{ fontWeight: 600 }}>Complete system setup to use TriageDesk</div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              Missing configuration: {setupMissingLabels.join(", ")}. See .claude/setup.md to finish setup.
            </p>
          </div>
          <Link href="/api/health" className="btn btn--sm">
            Check health
          </Link>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {metrics.map((m) => {
          const Icon = m.icon;
          return (
            <Link key={m.label} href={m.to} className="card card-hover metric">
              {/* Value first so every number sits on the same line across the
                  row, however the label wraps beneath it. */}
              <div className="metric-value">{m.value}</div>
              <div className="metric-label cluster" style={{ gap: 7, alignItems: "flex-start" }} data-hue={m.hue}>
                <Icon size={14} className="hue-text" style={{ marginTop: 2 }} aria-hidden="true" />
                {m.label}
              </div>
            </Link>
          );
        })}
      </div>

      <div className="card">
        <div className="panel-head">
          <div className="section-title">Workflow</div>
        </div>
        <div className="flow">
          {workflow.map((step) => {
            const Icon = step.icon;
            return (
              <div key={step.title} className="flow-step">
                <div className="between">
                  <span className="hue-chip" data-hue={step.hue} style={{ marginBottom: 12 }}>
                    <Icon size={14} aria-hidden="true" />
                  </span>
                  <span style={{ fontSize: 22, fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>
                    {step.value}
                  </span>
                </div>
                <div style={{ fontWeight: 600, marginTop: 4 }}>{step.title}</div>
                <div className="muted" style={{ fontSize: 13 }}>
                  {step.desc}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="split" style={{ alignItems: "stretch" }}>
        <div className="stack" style={{ gap: 16 }}>
          {featured ? (
            <div className="card">
              <div className="panel-head">
                <div className="section-title">Latest awaiting review</div>
              </div>
              <div className="card-pad">
                <div className="between wrap" style={{ gap: 10 }}>
                  <div style={{ fontWeight: 650, fontSize: 16 }}>{featured.triage.title}</div>
                  <span className="badge" data-hue={priorityHue(featured.triage.priority)}>
                    {sentenceCase(featured.triage.priority)}
                  </span>
                </div>
                <div className="cluster wrap" style={{ gap: 8, marginTop: 12 }}>
                  <span className="chip">
                    <Building2 size={13} /> {departmentName(featured.triage.department)}
                  </span>
                  {featured.triage.category.toLowerCase() !== departmentName(featured.triage.department).toLowerCase() ? (
                    <span className="chip">{featured.triage.category}</span>
                  ) : null}
                </div>
                <div className="ai-reason" style={{ marginTop: 14 }}>
                  {featured.triage.priorityReasoning}
                </div>
                <Link href={href(`/review/${featured.request.id}`)} className="btn btn--primary btn--sm" style={{ marginTop: 16 }}>
                  Review now <ArrowRight size={14} />
                </Link>
              </div>
            </div>
          ) : (
            <div className="card card-pad">
              <div className="empty" style={{ padding: "36px 20px" }}>
                <div className="empty-glyph">
                  <CheckCircle2 size={22} />
                </div>
                <div style={{ fontWeight: 600, color: "var(--fg)" }}>{isSetupRequired ? "Setup required" : "Queue clear"}</div>
                <div style={{ fontSize: 13 }}>
                  {isSetupRequired ? "Complete configuration before review items appear." : "No requests are waiting for review."}
                </div>
              </div>
            </div>
          )}

          <div className="card card-pad">
            <div className="between" style={{ marginBottom: 16 }}>
              <div className="section-title">Priority distribution</div>
              <span className="eyebrow">Active tickets</span>
            </div>
            <StackBar
              segments={priorityDistribution.map((item) => ({
                value: item.count,
                hue: priorityHue(item.priority),
                label: sentenceCase(item.priority),
              }))}
            />
          </div>

          {/* Recent activity fills the rest of the left column (below priority) and
              scrolls internally so it never runs long or leaves a gap. */}
          <div className="card" style={{ display: "flex", flexDirection: "column", flex: "1 1 0", minHeight: 200, overflow: "hidden" }}>
            <div className="panel-head">
              <div className="section-title">Recent activity</div>
              <Activity size={16} className="faint" />
            </div>
            <div className="card-pad" style={{ paddingTop: 6, paddingBottom: 8, flex: "1 1 0", minHeight: 0, overflowY: "auto" }}>
              {recentActivity.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  No activity yet.
                </p>
              ) : (
                <div className="feed">
                  {recentActivity.map((item) => (
                    <div key={item.id} className="feed-item">
                      <div className="feed-rail">
                        <span className="feed-dot" />
                        <span className="feed-line" />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13.5 }}>{item.action}</div>
                        <div className="cluster wrap" style={{ gap: 8, marginTop: 2 }}>
                          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                            {item.ticketId ?? item.requestId}
                          </span>
                          <span className="faint" style={{ fontSize: 11.5 }}>
                            {item.actor} · {new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="stack" style={{ gap: 16 }}>
          <div className="card card-pad">
            <div className="between" style={{ marginBottom: 8 }}>
              <div className="section-title">Resolution trend</div>
              <span className="eyebrow">Last 7 days</span>
            </div>
            <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums" }}>
              {trendTotal}
              <span className="muted" style={{ fontSize: 13, fontWeight: 400, letterSpacing: 0, marginLeft: 8 }}>
                closed
              </span>
            </div>
            <div style={{ marginTop: 12 }}>
              <TrendChart points={resolutionTrend.map((item) => item.resolved)} labels={resolutionTrend.map((item) => item.label)} />
            </div>
          </div>

          <div className="card card-pad">
            <div className="between" style={{ marginBottom: 12 }}>
              <div className="section-title">Department workload</div>
              <span className="eyebrow">Active tickets</span>
            </div>
            {activeDepartments.length === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>
                No active tickets.
              </p>
            ) : (
              activeDepartments.map((item) => (
                <HBar key={item.department} label={departmentName(item.department)} value={item.count} max={departmentMax} />
              ))
            )}
          </div>

          <div className="card card-pad">
            <div className="section-title" style={{ marginBottom: 12 }}>
              Quick actions
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <QuickLink href={href("/submit")} icon={Plus} label="Submit a request" />
              <QuickLink href={href("/review")} icon={Inbox} label="Open review queue" badge={counts.newRequests} />
              <QuickLink href={href("/tickets")} icon={Ticket} label="Browse all tickets" />
              <QuickLink href="/onboarding" icon={Building2} label="Manage workspace" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
