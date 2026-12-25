import React, { useEffect, useMemo, useState } from "react";

export const ADMIN_PAGE_SIZE = 25;

export function usePagination(rows, pageSize = ADMIN_PAGE_SIZE, resetKey = "") {
  const list = Array.isArray(rows) ? rows : [];
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const total = list.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const start = (currentPage - 1) * pageSize;

  const pageRows = useMemo(
    () => list.slice(start, start + pageSize),
    [list, start, pageSize]
  );

  return { pageRows, page: currentPage, setPage, pageCount, total, start, pageSize };
}

export function AdminPagination({ page, pageCount, total, start, pageSize = ADMIN_PAGE_SIZE, onChange, label = "records" }) {
  if (!total || total <= 0) return null;
  const end = Math.min(start + pageSize, total);
  const pages = pageCount <= 7
    ? Array.from({ length: pageCount }, (_, i) => i + 1)
    : [...new Set([1, page - 1, page, page + 1, pageCount])]
        .filter(n => n >= 1 && n <= pageCount)
        .sort((a, b) => a - b);

  return (
    <div className="pg-admin-pager" aria-label={`Pagination for ${label}`}>
      <span className="pg-admin-pager-summary">
        Showing <b>{start + 1}–{end}</b> of <b>{total}</b> {label}
      </span>
      {pageCount > 1 && (
        <div className="pg-admin-pager-controls">
          <button
            type="button"
            className="pg-admin-pager-btn"
            disabled={page <= 1}
            onClick={() => onChange(Math.max(1, page - 1))}
          >
            Previous
          </button>
          {pages.map((num, idx) => (
            <React.Fragment key={num}>
              {idx > 0 && num - pages[idx - 1] > 1 && (
                <span className="pg-admin-pager-dots">…</span>
              )}
              <button
                type="button"
                className={`pg-admin-pager-btn ${page === num ? "is-active" : ""}`}
                aria-current={page === num ? "page" : undefined}
                onClick={() => onChange(num)}
              >
                {num}
              </button>
            </React.Fragment>
          ))}
          <button
            type="button"
            className="pg-admin-pager-btn"
            disabled={page >= pageCount}
            onClick={() => onChange(Math.min(pageCount, page + 1))}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
