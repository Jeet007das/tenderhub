import { cn } from "@/lib/utils"

/** TenderHub wordmark: a stacked-document glyph in a gradient tile. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-primary via-chart-5 to-saffron text-primary-foreground shadow-md shadow-primary/30",
        className,
      )}
    >
      <svg viewBox="0 0 24 24" className="size-[60%]" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
        <path d="M9 13h6M9 17h4" />
      </svg>
    </div>
  )
}

export function BrandName({ className }: { className?: string }) {
  return (
    <span className={cn("font-heading text-lg font-extrabold tracking-tight", className)}>
      Tender<span className="text-saffron">Hub</span>
    </span>
  )
}
