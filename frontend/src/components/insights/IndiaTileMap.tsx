import { useMemo, type ReactNode } from "react"
import { useNavigate } from "react-router"

import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatNumber } from "@/lib/format"
import { useStates } from "@/lib/queries"
import { cn } from "@/lib/utils"

const COLS = 9
const ROWS = 7

export interface IndiaTileMapProps {
  /** state_code → value. Missing codes count as 0. */
  values: Record<string, number>
  metricLabel?: string
  format?: (value: number) => string
  selected?: string | null
  /** Fade tiles outside this region (e.g. "South"). */
  region?: string | null
  onSelect?: (code: string) => void
  loading?: boolean
  showLegend?: boolean
  className?: string
  /** Extra tooltip content per state. */
  details?: (code: string) => ReactNode
}

/**
 * India as a 9×7 tile grid (positions from GET /api/meta/states). Tiles are coloured on a
 * square-root scale so a few very large states don't wash everyone else out.
 */
export function IndiaTileMap({
  values,
  metricLabel = "Tenders",
  format = formatNumber,
  selected,
  region,
  onSelect,
  loading,
  showLegend = true,
  className,
  details,
}: IndiaTileMapProps) {
  const states = useStates()
  const navigate = useNavigate()
  const max = useMemo(() => Math.max(1, ...Object.values(values).map((v) => v || 0)), [values])

  if (states.isLoading || loading) {
    return <Skeleton className={cn("aspect-[9/7] w-full rounded-xl", className)} />
  }
  const tiles = states.data ?? []
  const select = onSelect ?? ((code: string) => navigate(`/states/${code}`))

  return (
    <div className={cn("space-y-3", className)}>
      <div
        role="list"
        aria-label={`India tile map: ${metricLabel} by state`}
        className="grid w-full gap-1 sm:gap-1.5"
        style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${ROWS}, auto)` }}
      >
        {tiles.map((s) => {
          const value = values[s.code] ?? 0
          const t = Math.sqrt(value / max)
          const faded = Boolean(region) && s.region !== region
          const strong = t > 0.55
          return (
            <Tooltip key={s.code}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  role="listitem"
                  aria-label={`${s.name}: ${format(value)} ${metricLabel.toLowerCase()}`}
                  onClick={() => select(s.code)}
                  style={{
                    gridColumnStart: s.tile_x + 1,
                    gridRowStart: s.tile_y + 1,
                    background: value
                      ? `color-mix(in oklch, var(--primary) ${Math.round(12 + t * 83)}%, var(--card))`
                      : "var(--muted)",
                  }}
                  className={cn(
                    "group relative flex aspect-square min-w-0 flex-col items-center justify-center rounded-md text-[10px] font-bold ring-1 ring-border/60 transition-all duration-150 hover:z-10 hover:scale-110 hover:shadow-lg focus-visible:z-10 focus-visible:scale-110 sm:rounded-lg sm:text-xs",
                    strong ? "text-primary-foreground" : "text-foreground",
                    selected === s.code && "z-10 scale-110 ring-2 ring-saffron shadow-lg",
                    faded && "opacity-25",
                  )}
                >
                  <span>{s.code}</span>
                  <span className={cn("hidden text-[9px] font-medium opacity-80 tabular md:block", strong ? "" : "text-muted-foreground")}>
                    {value ? format(value) : "–"}
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" className="text-left">
                <p className="font-semibold">{s.name}</p>
                <p className="tabular">
                  {metricLabel}: {format(value)}
                </p>
                <p className="text-[11px] opacity-80">
                  {s.region} · {s.kind === "ut" ? "Union territory" : "State"}
                </p>
                {details?.(s.code)}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      {showLegend && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span>0</span>
          <div
            className="h-2 flex-1 rounded-full"
            style={{
              background:
                "linear-gradient(90deg, color-mix(in oklch, var(--primary) 12%, var(--card)), color-mix(in oklch, var(--primary) 95%, var(--card)))",
            }}
          />
          <span className="tabular">{format(max)}</span>
          <span className="hidden sm:inline">· {metricLabel}</span>
        </div>
      )}
    </div>
  )
}
