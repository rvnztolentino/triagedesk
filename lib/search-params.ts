// Helpers for reading page search params, which anyone can edit in the URL.

export type SearchParam = string | string[] | undefined;

// Far past any real page, and small enough to stay a valid database offset.
const MAX_PAGE = 10_000;

// A repeated query parameter arrives as an array. Only the first value is used.
export function firstValue(value: SearchParam) {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export function pageNumber(value: SearchParam) {
  const page = Math.floor(Number(firstValue(value)));
  return page >= 1 ? Math.min(page, MAX_PAGE) : 1;
}
