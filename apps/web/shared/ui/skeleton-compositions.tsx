import { Skeleton } from "@/shared/ui/skeleton";
const shimmer = "block animate-atlas-shimmer rounded-[5px] bg-[length:220%_100%] bg-[linear-gradient(100deg,var(--surface-muted)_25%,color-mix(in_srgb,var(--surface-muted)_56%,var(--line))_48%,var(--surface-muted)_70%)]";
const titleShimmer = "block animate-atlas-shimmer rounded-[7px] bg-[length:220%_100%] bg-[linear-gradient(100deg,color-mix(in_srgb,var(--line)_72%,var(--surface-muted))_25%,color-mix(in_srgb,var(--line)_94%,var(--surface-muted))_48%,color-mix(in_srgb,var(--line)_72%,var(--surface-muted))_70%)]";

export function SkeletonHeading() {
  return (
    <div className="page-skeleton-heading mb-1 grid justify-items-start gap-2.5">
      <div className="page-skeleton-heading-title grid w-[min(460px,86%)] gap-1.5 max-[520px]:w-[min(340px,88%)] max-[520px]:gap-1">
        <Skeleton as="b" className={`${titleShimmer} h-10 w-full max-[520px]:h-8`} />
        <Skeleton as="b" className={`${titleShimmer} hidden h-[34px] w-[64%] max-[520px]:block max-[520px]:h-[27px]`} />
      </div>
      <Skeleton as="span" className={`${shimmer} h-2.5 w-[min(560px,90%)]`} />
    </div>
  );
}

export function SkeletonMetrics({ count = 3, columns = 3 }: { count?: number; columns?: 2 | 3 }) {
  return (
    <div className={`page-skeleton-metrics grid ${columns === 2 ? "grid-cols-2" : "grid-cols-3 max-[980px]:grid-cols-2"} gap-3`}>
      {Array.from({ length: count }, (_, index) => (
        <div className="page-skeleton-card page-skeleton-metric grid min-h-[112px] content-center gap-[11px] rounded-panel border border-line bg-surface p-[18px] max-[760px]:p-[15px] max-[520px]:p-[13px] max-[760px]:min-h-24 max-[520px]:min-h-[86px]" key={index}>
          <Skeleton as="i" className={`${shimmer} h-2 w-[44%]`} />
          <Skeleton as="b" className={`${shimmer} h-[22px] w-[68%]`} />
          <Skeleton as="span" className={`${shimmer} h-[7px] w-[38%]`} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5, columns = 4 }: { rows?: number; columns?: number }) {
  const columnsStyle = { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` };

  return (
    <div className="page-skeleton-table grid min-w-0 gap-[13px]" aria-hidden="true">
      <div className="page-skeleton-table-head grid gap-3 pb-[3px] max-[520px]:gap-[7px]" style={columnsStyle}>
        {Array.from({ length: columns }, (_, index) => <Skeleton as="i" className={`${shimmer} h-[7px] w-[65%]`} key={index} />)}
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div className="page-skeleton-table-row grid gap-3 border-b border-line pb-3 max-[520px]:gap-[7px]" key={row} style={columnsStyle}>
          {Array.from({ length: columns }, (_, column) => (
            <Skeleton as="i" className={`${shimmer} h-2 ${column === columns - 1 ? "w-[72%] justify-self-end" : "w-full"}`} key={column} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonFields({ count = 4, columns = 2 }: { count?: number; columns?: 1 | 2 }) {
  return (
    <div className={`page-skeleton-fields grid ${columns === 1 ? "grid-cols-1" : "grid-cols-2 max-[760px]:grid-cols-1"} gap-x-[14px] gap-y-[15px]`}>
      {Array.from({ length: count }, (_, index) => (
        <div className="page-skeleton-field grid gap-2" key={index}>
          <Skeleton as="i" className={`${shimmer} h-[7px] w-[34%]`} />
          <Skeleton as="span" className={`${shimmer} h-[39px] rounded-lg border border-line bg-surface-muted`} />
        </div>
      ))}
      <Skeleton as="b" className={`${shimmer} col-span-full mt-0.5 h-[37px] w-[132px] rounded-lg`} />
    </div>
  );
}

export const skeletonCardClass = "page-skeleton-card min-w-0 rounded-panel border border-line bg-surface p-[18px] max-[760px]:p-[15px] max-[520px]:p-[13px]";
export const skeletonCardBodyClass = "grid gap-[17px]";
export const skeletonCardHeadingClass = "page-skeleton-card-heading flex items-center justify-between gap-[14px]";
export const skeletonBarClass = shimmer;
