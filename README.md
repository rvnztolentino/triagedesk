<p align="center">
  <picture><img src="public/icons/icon-192x192.png" alt="TriageDesk icon" width="96" height="96"></picture>
</p>

<h1 align="center">TriageDesk</h1>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs" alt="Next.js">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white" alt="React">
  <img src="https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  <a href="https://github.com/rvnztolentino/triagedesk/actions/workflows/ci.yml"><img src="https://github.com/rvnztolentino/triagedesk/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

TriageDesk is an AI triage tool for operations requests in schools, clinics, offices, and facilities teams. Staff describe a problem, AI drafts a priority and department, and an admin reviews the draft before it becomes a tracked ticket.

**Live demo:** [triagedesk.org](https://triagedesk.org). Click "Live demo" for a temporary workspace, no account needed.

![TriageDesk demo: a request is submitted, triaged by AI, approved by an admin, and becomes a ticket](public/docs/preview.gif)

## Features

- Workspaces with invite codes and requester, admin, and owner roles
- AI triage drafts that an admin approves, rejects, or marks as a duplicate
- Tickets with activity history and in-app notifications
- Private file attachments on requests
- A no-account live demo that gives each visitor a temporary workspace

## Requirements

- Node.js 24
- pnpm 10
- Accounts on Clerk, Supabase, and Groq

## Setup

1. Install dependencies.

   ```sh
   pnpm install
   ```

2. Create your local env file.

   ```sh
   cp .env.example .env.local
   ```

3. **Clerk:** create an app and copy its keys into `.env.local`. Turn on email/password sign-in with email codes. Turn on Google if you want Google sign-in.

4. **Supabase:** create a project and run these in the SQL editor, in order:
   - `supabase/schema.sql` creates the tables and the private `request-attachments` bucket. It is safe to run again.
   - `supabase/reset_workspace_seed.sql` fills the Demo Clinic workspace with sample data. The live demo copies this workspace, so skip it and demos start empty.

5. **Groq:** create an API key and add it to `.env.local`.

6. Set `SEED_ADMIN_EMAIL` to the email you will sign up with. That account becomes the owner.

7. Start the app and open `http://localhost:3000/api/health`. It should return `ok: true`.

   ```sh
   pnpm dev
   ```

## Configuration

Required:

```env
AI_PROVIDER=groq
GROQ_API_KEY=
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SEED_ADMIN_EMAIL=
```

Required in production:

- `RATE_LIMIT_SALT`: salt for the hashed rate-limit keys. Generate it with `openssl rand -hex 32`.

Optional:

- `DEMO_SESSION_SECRET`: turns on the live demo. Generate it with `openssl rand -hex 32`. Left blank, the demo stays off.
- `DEMO_ENABLED=false`: turns the demo off without a deploy.
- `NEXT_PUBLIC_SITE_URL`: the app's public URL. Defaults to `VERCEL_URL`, then `http://localhost:3000`.
- `NEXT_PUBLIC_CONTACT_EMAIL`: the support email shown on the landing page. It ends up in the browser bundle, so it is public.
- `SUPABASE_REQUEST_ATTACHMENTS_BUCKET`: the attachment bucket name. Defaults to `request-attachments`.
- `RESEND_API_KEY` and `EMAIL_FROM`: turn on email notifications through Resend. `NEXT_PUBLIC_SITE_URL` must also be set, because the emails link to it.
- `HEALTHCHECK_TOKEN`: unlocks detailed `/api/health` output in production.
- `GROQ_MODEL`, `GROQ_MAX_COMPLETION_TOKENS`, `GROQ_REASONING_EFFORT`: tune the AI model. The defaults work.
- `SENTRY_*` and `NEXT_PUBLIC_SENTRY_DSN`: error monitoring.
- `SUPABASE_ACCESS_TOKEN`: used only by the Supabase MCP server. Copy `.mcp.json.example` to `.mcp.json` to use it.

Keep `CLERK_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DEMO_SESSION_SECRET` on the server only, and never commit real keys.

## How to Run

```sh
pnpm dev                  # development server
pnpm build && pnpm start  # production build
```

Run these checks before opening a pull request. CI runs all of them, plus `pnpm build`.

```sh
pnpm lint
pnpm typecheck
pnpm test
```

## Important Notes

- **Authorization is in app code.** The app uses the Supabase service-role key, so Row Level Security is not a backstop.
- **Admins approve every triage draft.** If Groq fails, keyword rules draft it instead.
- **Hazard language is never Low priority.**
- **The AI sees only** the description, location, urgency note, and department names. It never gets attachments, contact names, account details, replies, or other tickets.
- **Email is optional.** Emails never include names or messages, and demos never send any.
- **Limits:** 3 workspaces per user, 20 members per workspace, 3 attachments of 10 MiB per request.
- **Demo workspaces** expire after 4 hours and cannot upload files or invite members.

## Tech Stack

- Next.js 16, React 19, TypeScript 6, Tailwind CSS 4
- Clerk for sign-in
- Supabase for the database and file storage
- Groq for AI triage
- Resend for email (optional)
- Zod for validation, Vitest for tests
- Sentry for error monitoring (optional)

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, conventions, and the checks CI runs, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for expected conduct. Open an issue before starting anything large.

## Security

Report vulnerabilities privately through [GitHub's private vulnerability reporting](https://github.com/rvnztolentino/triagedesk/security/advisories/new), not as a public issue. [SECURITY.md](SECURITY.md) covers scope, the disclosure process, and the known design limitations to read before deploying your own instance.

## License

[MIT](LICENSE). Copyright (c) 2026 Renz Tolentino.
