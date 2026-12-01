import type { Metadata } from "next";
import { PublicNotFound, WorkspaceNotFound } from "@/components/not-found-view";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: false },
};

// Covers unmatched URLs and every notFound() call. The user lookup is cached per
// request and the root layout already makes it, so this adds no extra query.
export default async function NotFound() {
  const user = await getCurrentUser();
  return user ? <WorkspaceNotFound /> : <PublicNotFound />;
}
