import { cn } from "@/shared/utils/cn"

type SkeletonProps = React.HTMLAttributes<HTMLElement> & {
  as?: "div" | "span" | "b" | "i"
}

function Skeleton({ className, as: Component = "div", ...props }: SkeletonProps) {
  return (
    <Component
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-muted", className)}
      {...props}
    />
  )
}

export { Skeleton }
