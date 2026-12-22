import { cn } from "@/lib/utils"

import { diffObjects, showValue, type Obj } from "./utils"

/** Side-by-side before/after view; changed keys are highlighted. */
export function JsonDiff({ before, after }: { before: Obj; after: Obj }) {
  const rows = diffObjects(before, after)
  if (!rows.length) return <p className="text-sm text-muted-foreground">No field-level changes were recorded.</p>
  const changed = rows.filter((r) => r.change !== "same").length
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {changed} of {rows.length} field{rows.length === 1 ? "" : "s"} changed
      </p>
      <div className="overflow-hidden rounded-lg border text-xs">
        <div className="grid grid-cols-[minmax(7rem,0.8fr)_1fr_1fr] bg-muted/50 font-semibold">
          <div className="px-3 py-2">Field</div>
          <div className="px-3 py-2">Before</div>
          <div className="px-3 py-2">After</div>
        </div>
        {rows.map((r) => (
          <div
            key={r.key}
            data-change={r.change}
            className={cn(
              "grid grid-cols-[minmax(7rem,0.8fr)_1fr_1fr] border-t",
              r.change === "same" && "text-muted-foreground",
              r.change !== "same" && "bg-warning/8",
            )}
          >
            <div className="px-3 py-2 font-mono font-medium break-all">{r.key}</div>
            <pre className={cn("px-3 py-2 font-mono whitespace-pre-wrap break-all", r.change !== "same" && r.change !== "added" && "bg-destructive/8 text-destructive")}>
              {showValue(r.before)}
            </pre>
            <pre className={cn("px-3 py-2 font-mono whitespace-pre-wrap break-all", r.change !== "same" && r.change !== "removed" && "bg-success/10 text-success")}>
              {showValue(r.after)}
            </pre>
          </div>
        ))}
      </div>
    </div>
  )
}
