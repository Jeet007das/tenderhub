import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Label, Pie, PieChart, XAxis, YAxis } from "recharts"

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { formatINR, formatNumber, TENDER_STATUS } from "@/lib/format"
import type { TenderStatus } from "@/lib/types"
import { cn } from "@/lib/utils"

import type { DomainMetric, StatusCount, TimelinePoint, TopBuyer, ValueBand } from "./types"

const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number)
  if (!y || !mo) return m
  return new Date(y, mo - 1, 1).toLocaleString("en-IN", { month: "short", year: "2-digit" })
}

const STATUS_COLORS: Record<string, string> = {
  draft: "var(--muted-foreground)",
  published: "var(--chart-1)",
  closed: "var(--chart-3)",
  under_evaluation: "var(--chart-5)",
  awarded: "var(--chart-2)",
  cancelled: "var(--chart-4)",
}

/** Published vs awarded tenders per month, with value as a secondary series. */
export function TimelineChart({
  data,
  className,
  metric = "count",
}: {
  data: TimelinePoint[]
  className?: string
  metric?: "count" | "value"
}) {
  const config: ChartConfig =
    metric === "count"
      ? { published: { label: "Published", color: "var(--chart-1)" }, awarded: { label: "Awarded", color: "var(--chart-2)" } }
      : { value: { label: "Value", color: "var(--chart-3)" } }
  const rows = data.map((d) => ({ ...d, label: monthLabel(d.month) }))
  return (
    <ChartContainer config={config} className={cn("aspect-auto h-64 w-full", className)}>
      <AreaChart data={rows} margin={{ left: 4, right: 8, top: 8 }}>
        <defs>
          {Object.keys(config).map((k) => (
            <linearGradient key={k} id={`fill-${k}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={`var(--color-${k})`} stopOpacity={0.45} />
              <stop offset="95%" stopColor={`var(--color-${k})`} stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={metric === "value" ? 64 : 36}
          tickFormatter={(v: number) => (metric === "value" ? formatINR(v) : formatNumber(v))}
        />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              indicator="dot"
              formatter={(value, name) => (
                <div className="flex w-full justify-between gap-4">
                  <span className="text-muted-foreground">{config[String(name)]?.label ?? String(name)}</span>
                  <span className="font-mono font-medium tabular">
                    {metric === "value" ? formatINR(Number(value)) : formatNumber(Number(value))}
                  </span>
                </div>
              )}
            />
          }
        />
        {Object.keys(config).map((k) => (
          <Area key={k} dataKey={k} type="monotone" stroke={`var(--color-${k})`} strokeWidth={2} fill={`url(#fill-${k})`} />
        ))}
        {metric === "count" && <ChartLegend content={<ChartLegendContent />} />}
      </AreaChart>
    </ChartContainer>
  )
}

/** Horizontal bars per domain (count or value). */
export function DomainBarChart({
  data,
  metric = "count",
  limit = 10,
  className,
  onSelect,
}: {
  data: DomainMetric[]
  metric?: "count" | "active" | "value"
  limit?: number
  className?: string
  onSelect?: (key: string) => void
}) {
  const rows = [...data].sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0)).slice(0, limit)
  const config: ChartConfig = { [metric]: { label: metric === "value" ? "Value" : metric === "active" ? "Open" : "Tenders", color: "var(--chart-1)" } }
  return (
    <ChartContainer config={config} className={cn("aspect-auto w-full", className)} style={{ height: Math.max(180, rows.length * 30) }}>
      <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 16 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" />
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="domain_name"
          tickLine={false}
          axisLine={false}
          width={150}
          tick={{ fontSize: 11 }}
          tickFormatter={(v: string) => (v.length > 22 ? `${v.slice(0, 21)}…` : v)}
        />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              hideIndicator
              formatter={(value) => (
                <span className="font-mono font-medium tabular">
                  {metric === "value" ? formatINR(Number(value)) : formatNumber(Number(value))}
                </span>
              )}
            />
          }
        />
        <Bar
          dataKey={metric}
          radius={[0, 6, 6, 0]}
          fill={`var(--color-${metric})`}
          className={cn(onSelect && "cursor-pointer")}
          onClick={(entry) => {
            const key = (entry as unknown as { domain_key?: string })?.domain_key
            if (onSelect && key) onSelect(key)
          }}
        />
      </BarChart>
    </ChartContainer>
  )
}

/** Donut of tender counts by status, with the total in the middle. */
export function StatusDonut({ data, className }: { data: StatusCount[]; className?: string }) {
  const rows = data.filter((d) => d.count > 0).map((d) => ({ ...d, fill: STATUS_COLORS[d.status] ?? "var(--chart-5)" }))
  const total = rows.reduce((s, d) => s + d.count, 0)
  const config: ChartConfig = Object.fromEntries(
    rows.map((d) => [d.status, { label: TENDER_STATUS[d.status as TenderStatus]?.label ?? d.status, color: d.fill }]),
  )
  return (
    <ChartContainer config={config} className={cn("mx-auto aspect-square max-h-64 w-full", className)}>
      <PieChart>
        <ChartTooltip cursor={false} content={<ChartTooltipContent nameKey="status" hideLabel />} />
        <Pie data={rows} dataKey="count" nameKey="status" innerRadius="58%" outerRadius="85%" strokeWidth={3} paddingAngle={2}>
          {rows.map((r) => (
            <Cell key={r.status} fill={r.fill} />
          ))}
          <Label
            content={({ viewBox }) => {
              if (viewBox && "cx" in viewBox && "cy" in viewBox) {
                return (
                  <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                    <tspan x={viewBox.cx} y={viewBox.cy} className="fill-foreground text-2xl font-bold">
                      {formatNumber(total)}
                    </tspan>
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 20} className="fill-muted-foreground text-xs">
                      tenders
                    </tspan>
                  </text>
                )
              }
              return null
            }}
          />
        </Pie>
        <ChartLegend content={<ChartLegendContent nameKey="status" />} className="flex-wrap gap-2" />
      </PieChart>
    </ChartContainer>
  )
}

/** Top buyers by value. */
export function TopBuyersChart({ data, className }: { data: TopBuyer[]; className?: string }) {
  const config: ChartConfig = { value: { label: "Value", color: "var(--chart-2)" } }
  return (
    <ChartContainer config={config} className={cn("aspect-auto w-full", className)} style={{ height: Math.max(200, data.length * 32) }}>
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 16 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" />
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="org_name"
          width={190}
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 11 }}
          tickFormatter={(v: string) => (v.length > 30 ? `${v.slice(0, 29)}…` : v)}
        />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              hideIndicator
              formatter={(value, _n, item) => (
                <div className="space-y-0.5">
                  <p className="font-mono font-medium tabular">{formatINR(Number(value))}</p>
                  <p className="text-muted-foreground">{formatNumber((item.payload as TopBuyer).count)} tenders</p>
                </div>
              )}
            />
          }
        />
        <Bar dataKey="value" radius={[0, 6, 6, 0]} fill="var(--color-value)" />
      </BarChart>
    </ChartContainer>
  )
}

/** Column chart for value bands or discount bands. */
export function BandChart({
  data,
  color = "var(--chart-5)",
  label = "Tenders",
  className,
}: {
  data: { band: string; count: number }[] | ValueBand[]
  color?: string
  label?: string
  className?: string
}) {
  const config: ChartConfig = { count: { label, color } }
  return (
    <ChartContainer config={config} className={cn("aspect-auto h-60 w-full", className)}>
      <BarChart data={data as { band: string; count: number }[]} margin={{ top: 8, left: 0, right: 8 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="band" tickLine={false} axisLine={false} tickMargin={8} tick={{ fontSize: 11 }} interval={0} />
        <YAxis tickLine={false} axisLine={false} width={36} tickFormatter={(v: number) => formatNumber(v)} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent hideIndicator />} />
        <Bar dataKey="count" radius={[6, 6, 0, 0]} fill="var(--color-count)" />
      </BarChart>
    </ChartContainer>
  )
}

/** Tiny sparkline used inside KPI cards. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const rows = values.map((v, i) => ({ i, v }))
  const config: ChartConfig = { v: { label: "Value", color: "var(--chart-1)" } }
  return (
    <ChartContainer config={config} className={cn("aspect-auto h-10 w-full", className)}>
      <AreaChart data={rows} margin={{ top: 2, bottom: 2, left: 0, right: 0 }}>
        <defs>
          <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-v)" stopOpacity={0.4} />
            <stop offset="95%" stopColor="var(--color-v)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area dataKey="v" type="monotone" stroke="var(--color-v)" strokeWidth={1.8} fill="url(#spark-fill)" isAnimationActive={false} />
      </AreaChart>
    </ChartContainer>
  )
}

/** Generic horizontal ranked bars: label + numeric value, with a custom formatter. */
export function RankedBarChart({
  data,
  label = "Value",
  color = "var(--chart-1)",
  format = formatNumber,
  limit = 10,
  labelWidth = 150,
  className,
  onSelect,
}: {
  data: { key: string; label: string; value: number }[]
  label?: string
  color?: string
  format?: (value: number) => string
  limit?: number
  labelWidth?: number
  className?: string
  onSelect?: (key: string) => void
}) {
  const rows = [...data].sort((a, b) => b.value - a.value).slice(0, limit)
  const config: ChartConfig = { value: { label, color } }
  const max = Math.max(12, Math.floor(labelWidth / 7))
  return (
    <ChartContainer config={config} className={cn("aspect-auto w-full", className)} style={{ height: Math.max(160, rows.length * 30) }}>
      <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 16 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" />
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="label"
          tickLine={false}
          axisLine={false}
          width={labelWidth}
          tick={{ fontSize: 11 }}
          tickFormatter={(v: string) => (v.length > max ? `${v.slice(0, max - 1)}…` : v)}
        />
        <ChartTooltip
          cursor={false}
          content={<ChartTooltipContent hideIndicator formatter={(value) => <span className="font-mono font-medium tabular">{format(Number(value))}</span>} />}
        />
        <Bar
          dataKey="value"
          radius={[0, 6, 6, 0]}
          fill="var(--color-value)"
          className={cn(onSelect && "cursor-pointer")}
          onClick={(entry) => {
            const key = (entry as unknown as { key?: string })?.key
            if (onSelect && key) onSelect(key)
          }}
        />
      </BarChart>
    </ChartContainer>
  )
}
