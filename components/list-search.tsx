"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";

interface ListSearchProps {
  label: string;
  query: string;
  // Must keep the same identity between renders, or the typing delay starts over.
  onSearch: (href: string) => void;
}

// Searches as you type, after a short pause, and goes back to page 1.
export function ListSearch({ label, query, onSearch }: ListSearchProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(query);
  const [seenQuery, setSeenQuery] = useState(query);
  const [sentQuery, setSentQuery] = useState(query);

  // A query this box did not send came from a link or the back button, so show it.
  // Otherwise the old text would be searched again. Its own searches are left alone,
  // because the user may have kept typing.
  if (query !== seenQuery) {
    setSeenQuery(query);
    if (query !== sentQuery) {
      setSentQuery(query);
      setValue(query);
    }
  }

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const nextQuery = value.trim();
      if (nextQuery === query) return;

      const nextParams = new URLSearchParams(searchParams.toString());
      if (nextQuery) {
        nextParams.set("q", nextQuery);
      } else {
        nextParams.delete("q");
      }
      nextParams.set("page", "1");

      setSentQuery(nextQuery);
      onSearch(`${pathname}?${nextParams.toString()}`);
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [onSearch, pathname, query, searchParams, value]);

  return (
    <div className="relative w-full sm:w-auto sm:min-w-[160px] sm:max-w-[320px] sm:flex-[1.5]">
      <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        type="search"
        maxLength={200}
        aria-label={label}
        placeholder={`${label}…`}
        className="input"
        style={{ paddingLeft: 30 }}
      />
    </div>
  );
}
