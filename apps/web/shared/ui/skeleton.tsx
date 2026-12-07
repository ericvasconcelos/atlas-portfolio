export function SkeletonHeading() {
  return <div className="page-skeleton-heading"><i /><b /><span /></div>;
}

export function SkeletonMetrics({ count = 3 }: { count?: number }) {
  return (
    <div className="page-skeleton-metrics">
      {Array.from({ length: count }, (_, index) => <div className="page-skeleton-card page-skeleton-metric" key={index}><i /><b /><span /></div>)}
    </div>
  );
}

export function SkeletonTable({ rows = 5, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <div className="page-skeleton-table" aria-hidden="true">
      <div className="page-skeleton-table-head" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{Array.from({ length: columns }, (_, index) => <i key={index} />)}</div>
      {Array.from({ length: rows }, (_, row) => <div className="page-skeleton-table-row" key={row} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{Array.from({ length: columns }, (_, column) => <i key={column} />)}</div>)}
    </div>
  );
}

export function SkeletonFields({ count = 4 }: { count?: number }) {
  return (
    <div className="page-skeleton-fields">
      {Array.from({ length: count }, (_, index) => <div className="page-skeleton-field" key={index}><i /><span /></div>)}
      <b />
    </div>
  );
}
