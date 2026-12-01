import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BrandIcon } from "@/components/brand-icon";
import { ThemeToggle } from "@/components/theme-controls";

function NotFoundMessage({ description, children }: { description: string; children: ReactNode }) {
  return (
    <div className="empty" style={{ maxWidth: 460 }}>
      <h1 className="page-title text-fg">Page not found</h1>
      <p style={{ fontSize: 14.5, lineHeight: 1.6, textWrap: "balance" }}>{description}</p>
      <div className="cluster wrap" style={{ gap: 10, marginTop: 12, justifyContent: "center" }}>
        {children}
      </div>
    </div>
  );
}

// Renders inside the workspace shell, which already has the brand, the theme switch,
// and the <main> landmark. The copy covers a missing page, a missing workspace, and a
// workspace the user has not joined, without saying which one it was.
export function WorkspaceNotFound() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <NotFoundMessage description="This page or workspace doesn't exist, or you don't have access to it.">
        <Link href="/" className="btn btn--primary">
          <ArrowLeft size={15} /> Back to home
        </Link>
        <Link href="/onboarding" className="btn">
          View workspaces
        </Link>
      </NotFoundMessage>
    </div>
  );
}

// Signed-out visitors have no shell, so this page brings its own header. It does not
// reuse HomeHeader, whose links point at sections that only exist on the landing page.
export function PublicNotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5" aria-label="TriageDesk home">
          <BrandIcon size={26} className="rounded-md" />
          <span className="text-[15px] font-semibold tracking-tight text-fg">TriageDesk</span>
        </Link>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <NotFoundMessage description="The page you're looking for doesn't exist or may have moved.">
          <Link href="/" className="btn btn--primary">
            <ArrowLeft size={15} /> Back to home
          </Link>
          <Link href="/login" className="btn">
            Sign in
          </Link>
        </NotFoundMessage>
      </main>
    </div>
  );
}
