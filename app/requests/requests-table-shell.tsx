"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition, type ReactNode } from "react";
import { ListSearch } from "@/components/list-search";
import { sentenceCase } from "@/lib/format";
import { requestStatuses } from "@/lib/schema";

function RequestsTableSkeleton() {
  return (
    <div className="card">
      <div className="list">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} style={{ padding: "14px 18px" }}>
            <div className="data-row grid-cols-1 gap-2 sm:grid-cols-[84px_minmax(0,1fr)_auto] sm:gap-3.5">
              <div className="h-3.5 w-14 animate-pulse rounded bg-surface-hover" />
              <div>
                <div className="h-4 w-52 max-w-full animate-pulse rounded bg-surface-hover" />
                <div className="mt-2 h-3 w-64 max-w-full animate-pulse rounded bg-surface-hover" />
              </div>
              <div className="h-5 w-16 animate-pulse rounded-full bg-surface-hover" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RequestsTableShell({
  query,
  status,
  children,
}: {
  query: string;
  status: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loading, startTransition] = useTransition();

  const handleSearch = useCallback((href: string) => {
    startTransition(() => router.replace(href, { scroll: false }));
  }, [router]);

  function handleStatusChange(nextStatus: string) {
    const nextParams = new URLSearchParams(searchParams.toString());
    if (nextStatus) {
      nextParams.set("status", nextStatus);
    } else {
      nextParams.delete("status");
    }
    nextParams.set("page", "1");
    startTransition(() => router.push(`${pathname}?${nextParams.toString()}`));
  }

  return (
    <div aria-busy={loading ? true : undefined}>
      <div className="filter-bar" role="search">
        <ListSearch label="Search requests" query={query} onSearch={handleSearch} />
        <select
          className="select min-w-0 flex-1 sm:flex-none"
          aria-label="Filter by status"
          value={status}
          onChange={(event) => handleStatusChange(event.target.value)}
        >
          <option value="">All statuses</option>
          {requestStatuses.map((value) => (
            <option key={value} value={value}>{sentenceCase(value)}</option>
          ))}
        </select>
      </div>

      {loading ? <RequestsTableSkeleton /> : <div className="space-y-5">{children}</div>}
    </div>
  );
}
