import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { captureOperationalError } from "@/lib/monitoring";
import type { NotificationType } from "@/lib/schema";
import { enforceRateLimit } from "@/lib/security";
import { scopedWorkspaceHref } from "@/lib/workspace-routing";

// Optional email copies of the notifications people most need to act on, sent with
// Resend's REST API. Off until every setting below is present. The in-app notification
// is always the main one, so nothing here may break or slow down the action behind it.

const RESEND_BATCH_ENDPOINT = "https://api.resend.com/emails/batch";
// Resend's limit. A workspace has far fewer members.
const MAX_BATCH_SIZE = 100;
const SEND_TIMEOUT_MS = 8000;
const MAX_SEND_ATTEMPTS = 2;

// Fixed wording only. Names and messages are written by users, and putting them in an
// email would let anyone send their own text or links from this app's domain.
const EMAILS: Partial<Record<NotificationType, { subject: string; text: string }>> = {
  request_approved: { subject: "Your request was approved", text: "Your request was approved and is now a ticket." },
  request_rejected: { subject: "Your request was rejected", text: "Your request was reviewed and rejected. Open it to read the reason." },
  request_info_requested: { subject: "Your request needs more information", text: "An admin asked a question about your request. Reply to send it back for review." },
  request_hazard: { subject: "Possible safety hazard", text: "A requester's reply mentions a possible hazard. Open it to check the priority." },
};

export interface EmailableNotification {
  workspaceId: string;
  userId: string;
  type: NotificationType;
  link?: string;
}

// Needs the real site address, because an email link cannot fall back to localhost or a
// preview deployment.
function emailConfig() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!apiKey || !from || !siteUrl || !URL.canParse(siteUrl)) return null;
  return { apiKey, from, origin: new URL(siteUrl).origin };
}

export function isEmailConfigured() {
  return emailConfig() !== null;
}

// Call with notifications that share a type, workspace, and link. Returns right away:
// the sending happens after the response.
export function scheduleNotificationEmails(client: SupabaseClient, notifications: EmailableNotification[]) {
  if (!notifications[0] || !EMAILS[notifications[0].type] || !isEmailConfigured()) return;

  try {
    after(() => sendNotificationEmails(client, notifications));
  } catch (error) {
    captureOperationalError(error, { area: "email_schedule" });
  }
}

export async function sendNotificationEmails(client: SupabaseClient, notifications: EmailableNotification[]) {
  try {
    const config = emailConfig();
    const [first] = notifications;
    const content = first && EMAILS[first.type];
    if (!config || !content || !first.link) return;

    const recipients = await findRecipients(client, first.workspaceId, notifications.map((item) => item.userId));
    if (!recipients) return;

    await enforceEmailLimits(first, recipients.addresses.length);

    const reference = first.link.match(/\/([A-Z]+-\d+)$/)?.[1];
    const url = `${config.origin}${scopedWorkspaceHref(recipients.workspaceSlug, first.link)}`;
    await sendBatch(
      config.apiKey,
      // One email each, so nobody sees anyone else's address.
      recipients.addresses.map((address) => ({
        from: config.from,
        to: [address],
        subject: reference ? `${content.subject} (${reference})` : content.subject,
        text: `${content.text}\n\n${url}\n\nYou received this because you are a member of this TriageDesk workspace.`,
      })),
    );
  } catch (error) {
    captureOperationalError(error, { area: "notification_email" });
  }
}

// Looked up when sending, so someone who has left the workspace gets nothing. Demo
// workspaces and demo profiles never get email: their addresses are not real.
async function findRecipients(client: SupabaseClient, workspaceId: string, userIds: string[]) {
  const { data, error } = await client
    .from("workspace_members")
    .select("user_id, user_profiles!inner(email, is_demo), workspaces!inner(slug, is_demo)")
    .eq("workspace_id", workspaceId)
    .in("user_id", userIds);
  if (error) throw new Error(`Find email recipients failed: ${error.message}`);

  type Row = {
    user_profiles: { email: string; is_demo: boolean | null } | null;
    workspaces: { slug: string; is_demo: boolean | null } | null;
  };
  const rows = (data ?? []) as unknown as Row[];
  const workspace = rows[0]?.workspaces;
  if (!workspace || workspace.is_demo) return undefined;

  const addresses = new Set(rows.flatMap(({ user_profiles: profile }) => (profile?.email && !profile.is_demo ? [profile.email] : [])));
  if (addresses.size === 0) return undefined;
  return { workspaceSlug: workspace.slug, addresses: [...addresses].slice(0, MAX_BATCH_SIZE) };
}

// Counted per recipient, like Resend's quota. Hazard alerts have their own allowance,
// so routine email cannot use it up, and a limit for each request or ticket, so one
// person's replies cannot use it up either. Throws when a limit is reached.
async function enforceEmailLimits(notification: EmailableNotification, recipientCount: number) {
  const hazard = notification.type === "request_hazard";
  if (hazard) {
    await enforceRateLimit({
      scope: "email_hazard_record_hour",
      keyParts: [notification.workspaceId, notification.link ?? ""],
      limit: 3,
      windowSeconds: 60 * 60,
      message: "Hazard email limit reached for this record.",
    });
  }
  await enforceRateLimit({
    scope: hazard ? "email_hazard_workspace_day" : "email_workspace_day",
    keyParts: [notification.workspaceId],
    limit: hazard ? 100 : 50,
    windowSeconds: 24 * 60 * 60,
    incrementBy: recipientCount,
    message: "Workspace daily email limit reached.",
  });
}

async function sendBatch(apiKey: string, emails: { from: string; to: string[]; subject: string; text: string }[]) {
  // The same key on both attempts, so a retry after a lost response cannot send twice.
  const idempotencyKey = crypto.randomUUID();

  for (let attempt = 1; ; attempt += 1) {
    let response: Response | undefined;
    try {
      response = await fetch(RESEND_BATCH_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
          // Resend can refuse direct API calls that do not send one.
          "User-Agent": "notification-mailer/1.0",
        },
        body: JSON.stringify(emails),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt === MAX_SEND_ATTEMPTS) throw error;
      continue;
    }

    if (response.ok) return;
    // Only the status: the response body can repeat a recipient's address. Anything
    // below 500 (a bad key, an unverified domain, a used-up quota) would fail again.
    if (response.status < 500 || attempt === MAX_SEND_ATTEMPTS) {
      throw new Error(`Resend refused the emails with status ${response.status}.`);
    }
  }
}
