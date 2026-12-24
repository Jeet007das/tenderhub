// MCP-UI resources in the chat: charts, tables and stat tiles that tools return as `ui://tenderhub/...` resources.
// TenderHub's own resources are data (backend: tenderhub_common/ui_resources.py), drawn here with Recharts, so they
// follow the theme, stay accessible and stay visible to the UI agent's Playwright. Nothing here runs HTML.
//
// Colour: an 8-slot categorical palette, validated (dataviz validate_palette.js) on the chat's light (#ffffff) and
// dark (card) surfaces, assigned in fixed order and never cycled; the server folds anything past 8 into "Other".
// Light slots 2–5 sit under 3:1 on white, so every chart has a table view and tooltips (the relief rule).
import { Component, useState, type ReactNode } from "react"
import { ArrowUpRight, BarChart3, Table2 } from "lucide-react"
import { Link } from "react-router"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Funnel,
  FunnelChart,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  RadialBar,
  RadialBarChart,
  Scatter,
  ScatterChart,
  Treemap,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts"

import { Button } from "@/components/ui/button"
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { formatINR, formatNumber } from "@/lib/format"
import type { UiChartSpec, UiResource, UiSpec, UiStatsSpec, UiTableSpec, UiUnit } from "@/lib/types"
import { cn } from "@/lib/utils"

import { formatValue, SERIES_COLORS } from "./uiFormat"

const SURFACE = "var(--card)" // the 2px gap between touching fills and the ring around dots
const BAR_MAX = 24
const SLICE_TYPES = new Set(["pie", "donut", "funnel", "radial", "treemap"])

/** Axis ticks: compact once they reach 10,000 (12K, 1.2M), rupees in lakh and crore. */
function tick(value: unknown, unit: UiUnit): string {
  if (typeof value !== "number") return String(value)
  if (unit === "inr") return formatINR(value)
  const abs = Math.abs(value)
  const suffix = unit === "pct" ? "%" : ""
  if (abs >= 1e6) return `${+(value / 1e6).toFixed(1)}M${suffix}`
  if (abs >= 1e4) return `${+(value / 1e3).toFixed(0)}K${suffix}`
  return `${formatNumber(value)}${suffix}`
}

const shorten = (limit: number) => (v: unknown) => {
  const s = String(v ?? "")
  return s.length > limit ? `${s.slice(0, limit - 1)}…` : s
}

/** Series colours as --color-<key>, swapped for dark mode by ChartContainer. */
function seriesConfig(spec: UiChartSpec): ChartConfig {
  if (SLICE_TYPES.has(spec.type)) {
    // One series, coloured per slice: the slice names become the config keys (slice_0 …).
    const config: ChartConfig = {}
    spec.rows.forEach((row, i) => {
      config[`slice_${i}`] = { label: String(row[spec.x.key] ?? ""), theme: SERIES_COLORS[i % SERIES_COLORS.length] }
    })
    config[spec.series[0].key] = { label: spec.series[0].label }
    return config
  }
  return Object.fromEntries(spec.series.map((s, i) => [s.key, { label: s.label, theme: SERIES_COLORS[i] }]))
}

function Tip({ spec }: { spec: UiChartSpec }) {
  const unitOf = (key: unknown) => spec.series.find((s) => s.key === key)?.unit ?? spec.unit
  return (
    <ChartTooltip
      cursor={spec.type === "line" || spec.type === "area" || spec.type === "stacked_area" ? true : { fillOpacity: 0.4 }}
      content={
        <ChartTooltipContent
          formatter={(value, name, item) => (
            <div className="flex w-full items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 shrink-0 rounded-[2px]" style={{ background: item.color ?? item.payload?.fill }} />
                {spec.series.find((s) => s.key === name)?.label ?? String(name)}
              </span>
              <span className="font-mono font-medium tabular">{formatValue(value, unitOf(item.dataKey ?? name))}</span>
            </div>
          )}
          hideIndicator
        />
      }
    />
  )
}

function Cartesian({ spec, compact }: { spec: UiChartSpec; compact: boolean }) {
  const { x, series, rows } = spec
  const many = series.length > 1
  const unit = series[0]?.unit ?? spec.unit
  const grid = <CartesianGrid vertical={false} strokeOpacity={0.6} />
  const legend = many ? <ChartLegend content={<ChartLegendContent />} /> : null
  const xAxis = (
    <XAxis
      dataKey={x.key}
      tickLine={false}
      axisLine={false}
      tickMargin={6}
      minTickGap={12}
      tickFormatter={shorten(compact ? 8 : 14)}
    />
  )
  const yAxis = <YAxis tickLine={false} axisLine={false} width={compact ? 40 : 52} tickFormatter={(v) => tick(v, unit)} />
  const stacked = spec.type === "stacked_bar" || spec.type === "stacked_area"

  if (spec.type === "hbar") {
    const width = compact ? 96 : 150
    return (
      <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 40 }} barGap={2}>
        <CartesianGrid horizontal={false} strokeOpacity={0.6} />
        <XAxis type="number" hide />
        <YAxis type="category" dataKey={x.key} tickLine={false} axisLine={false} width={width} tickFormatter={shorten(compact ? 14 : 24)} />
        <Tip spec={spec} />
        {legend}
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} fill={`var(--color-${s.key})`} radius={[0, 4, 4, 0]} maxBarSize={BAR_MAX}>
            {!many && <LabelList dataKey={s.key} position="right" className="fill-foreground" fontSize={10} formatter={(v: unknown) => tick(v, s.unit)} />}
          </Bar>
        ))}
      </BarChart>
    )
  }
  if (spec.type === "bar" || spec.type === "stacked_bar") {
    return (
      <BarChart data={rows} margin={{ top: 8, right: 4, left: 0 }} barGap={2}>
        {grid}
        {xAxis}
        {yAxis}
        <Tip spec={spec} />
        {legend}
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            stackId={stacked ? "a" : undefined}
            fill={`var(--color-${s.key})`}
            stroke={stacked ? SURFACE : undefined}
            strokeWidth={stacked ? 2 : 0}
            maxBarSize={BAR_MAX}
            radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : 0}
          />
        ))}
      </BarChart>
    )
  }
  if (spec.type === "line") {
    return (
      <LineChart data={rows} margin={{ top: 8, right: 12, left: 0 }}>
        {grid}
        {xAxis}
        {yAxis}
        <Tip spec={spec} />
        {legend}
        {series.map((s) => (
          <Line
            key={s.key}
            dataKey={s.key}
            type="monotone"
            stroke={`var(--color-${s.key})`}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            dot={rows.length <= 12 ? { r: 4, strokeWidth: 2, stroke: SURFACE, fill: `var(--color-${s.key})` } : false}
            activeDot={{ r: 5, strokeWidth: 2, stroke: SURFACE }}
            connectNulls
          />
        ))}
      </LineChart>
    )
  }
  if (spec.type === "area" || spec.type === "stacked_area") {
    return (
      <AreaChart data={rows} margin={{ top: 8, right: 12, left: 0 }}>
        {grid}
        {xAxis}
        {yAxis}
        <Tip spec={spec} />
        {legend}
        {series.map((s) => (
          <Area
            key={s.key}
            dataKey={s.key}
            type="monotone"
            stackId={stacked ? "a" : undefined}
            stroke={`var(--color-${s.key})`}
            strokeWidth={2}
            fill={`var(--color-${s.key})`}
            fillOpacity={stacked ? 0.35 : 0.1}
            connectNulls
          />
        ))}
      </AreaChart>
    )
  }
  // composed: bars, lines and areas on one value axis (the server refuses mixed units).
  return (
    <ComposedChart data={rows} margin={{ top: 8, right: 12, left: 0 }}>
      {grid}
      {xAxis}
      {yAxis}
      <Tip spec={spec} />
      {legend}
      {series.map((s) =>
        s.type === "line" ? (
          <Line key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} dot={false} connectNulls />
        ) : s.type === "area" ? (
          <Area key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} fill={`var(--color-${s.key})`} fillOpacity={0.1} />
        ) : (
          <Bar key={s.key} dataKey={s.key} fill={`var(--color-${s.key})`} radius={[4, 4, 0, 0]} maxBarSize={BAR_MAX} />
        ),
      )}
    </ComposedChart>
  )
}

function Slices({ spec }: { spec: UiChartSpec }) {
  const value = spec.series[0]
  const data: Record<string, string | number | null>[] = spec.rows.map((row, i) => ({
    ...row,
    name: String(row[spec.x.key] ?? ""),
    fill: `var(--color-slice_${i})`,
  }))
  const tip = (
    <ChartTooltip
      content={
        <ChartTooltipContent
          hideIndicator
          nameKey="name"
          formatter={(v, _n, item) => (
            <div className="flex w-full items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 shrink-0 rounded-[2px]" style={{ background: item.payload?.fill }} />
                {String(item.payload?.name ?? "")}
              </span>
              <span className="font-mono font-medium tabular">{formatValue(v, value.unit)}</span>
            </div>
          )}
        />
      }
    />
  )
  // Slices are keyed slice_0…, so the shared legend can't name them: this one lists name and value per slice.
  const legend = (
    <ChartLegend
      content={(props: { payload?: readonly { value?: unknown; color?: string; payload?: unknown }[] }) => (
        <ul className="flex flex-wrap justify-center gap-x-3 gap-y-1 pt-2 text-[11px]">
          {(props.payload ?? []).map((entry, i) => {
            const row = (entry.payload ?? {}) as Record<string, unknown>
            return (
              <li key={`${String(entry.value)}-${i}`} className="flex items-center gap-1.5">
                <span className="size-2 shrink-0 rounded-[2px]" style={{ background: entry.color }} />
                <span className="text-foreground">{String(entry.value ?? row.name ?? "")}</span>
                <span className="font-mono text-muted-foreground tabular">{tick(row[value.key], value.unit)}</span>
              </li>
            )
          })}
        </ul>
      )}
    />
  )
  if (spec.type === "funnel") {
    return (
      <FunnelChart>
        {tip}
        <Funnel dataKey={value.key} data={data} stroke={SURFACE} strokeWidth={2} isAnimationActive={false}>
          <LabelList position="right" dataKey="name" className="fill-foreground" fontSize={10} stroke="none" />
        </Funnel>
      </FunnelChart>
    )
  }
  if (spec.type === "radial") {
    return (
      <RadialBarChart data={data} innerRadius="25%" outerRadius="100%" startAngle={90} endAngle={-270} barSize={10}>
        {tip}
        {legend}
        <RadialBar dataKey={value.key} background cornerRadius={4} />
      </RadialBarChart>
    )
  }
  if (spec.type === "treemap") {
    return (
      <Treemap data={data} dataKey={value.key} nameKey="name" stroke={SURFACE} isAnimationActive={false}>
        {tip}
      </Treemap>
    )
  }
  const total = data.reduce((sum, r) => sum + (Number(r[value.key]) || 0), 0)
  return (
    <PieChart>
      {tip}
      {legend}
      <Pie
        data={data}
        dataKey={value.key}
        nameKey="name"
        innerRadius={spec.type === "donut" ? "58%" : 0}
        outerRadius="85%"
        stroke={SURFACE}
        strokeWidth={2}
        isAnimationActive={false}
      >
        {data.map((d, i) => (
          <Cell key={`${d.name}-${i}`} fill={String(d.fill)} />
        ))}
      </Pie>
      {spec.type === "donut" && (
        <text x="50%" y="46%" textAnchor="middle" dominantBaseline="middle" className="fill-foreground text-sm font-semibold">
          {tick(total, value.unit)}
        </text>
      )}
    </PieChart>
  )
}

function Polar({ spec }: { spec: UiChartSpec }) {
  return (
    <RadarChart data={spec.rows} outerRadius="72%">
      <Tip spec={spec} />
      {spec.series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
      <PolarGrid strokeOpacity={0.6} />
      <PolarAngleAxis dataKey={spec.x.key} tickFormatter={shorten(12)} tick={{ fontSize: 10 }} />
      <PolarRadiusAxis tick={false} axisLine={false} />
      {spec.series.map((s) => (
        <Radar key={s.key} dataKey={s.key} stroke={`var(--color-${s.key})`} strokeWidth={2} fill={`var(--color-${s.key})`} fillOpacity={0.1} />
      ))}
    </RadarChart>
  )
}

function Dots({ spec, compact }: { spec: UiChartSpec; compact: boolean }) {
  // Each series is a group of points: x from the x field, y from the series' field.
  const unit = spec.series[0]?.unit ?? spec.unit
  return (
    <ScatterChart margin={{ top: 8, right: 12, left: 0 }}>
      <CartesianGrid strokeOpacity={0.6} />
      <XAxis type="number" dataKey={spec.x.key} name={spec.x.label || spec.x.key} tickLine={false} axisLine={false} tickFormatter={(v) => tick(v, "number")} />
      <YAxis type="number" tickLine={false} axisLine={false} width={compact ? 40 : 52} tickFormatter={(v) => tick(v, unit)} />
      <ZAxis range={[64, 64]} />
      <Tip spec={spec} />
      {spec.series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
      {spec.series.map((s) => (
        <Scatter
          key={s.key}
          name={s.key}
          data={spec.rows.filter((r) => typeof r[s.key] === "number").map((r) => ({ ...r, y: r[s.key] }))}
          dataKey="y"
          fill={`var(--color-${s.key})`}
          stroke={SURFACE}
          strokeWidth={2}
        />
      ))}
    </ScatterChart>
  )
}

function chartHeight(spec: UiChartSpec, compact: boolean): number {
  if (spec.type === "hbar") return Math.min(Math.max(140, spec.rows.length * (spec.series.length > 1 ? 34 : 26) + 40), 520)
  if (SLICE_TYPES.has(spec.type) || spec.type === "radar") return compact ? 230 : 260
  return compact ? 200 : 240
}

function ChartView({ spec, compact }: { spec: UiChartSpec; compact: boolean }) {
  const body = SLICE_TYPES.has(spec.type) ? (
    <Slices spec={spec} />
  ) : spec.type === "radar" ? (
    <Polar spec={spec} />
  ) : spec.type === "scatter" ? (
    <Dots spec={spec} compact={compact} />
  ) : (
    <Cartesian spec={spec} compact={compact} />
  )
  return (
    <ChartContainer config={seriesConfig(spec)} className="aspect-auto w-full" style={{ height: chartHeight(spec, compact) }}>
      {body}
    </ChartContainer>
  )
}

/** The same data as a table: exact values, and the readable form for colour, screen readers and print. */
function chartAsTable(spec: UiChartSpec): UiTableSpec {
  return {
    ...spec,
    kind: "table",
    columns: [
      { key: spec.x.key, label: spec.x.label || "Item" },
      ...spec.series.map((s) => ({ key: s.key, label: s.label, unit: s.unit })),
    ],
  }
}

function TableView({ spec }: { spec: UiTableSpec }) {
  return (
    <div className="max-h-72 overflow-auto rounded-md border">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-muted/80 backdrop-blur">
          <tr>
            {spec.columns.map((c) => (
              <th key={c.key} scope="col" className={cn("px-2 py-1.5 text-left font-medium text-muted-foreground", c.unit && "text-right")}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.rows.map((row, i) => (
            <tr key={i} className="border-t">
              {spec.columns.map((c) => (
                <td key={c.key} className={cn("px-2 py-1.5", c.unit && "text-right font-mono tabular")}>
                  {c.unit ? formatValue(row[c.key], c.unit) : String(row[c.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function StatsView({ spec }: { spec: UiStatsSpec }) {
  return (
    <dl className="grid grid-cols-2 gap-2">
      {spec.items.map((s) => (
        <div key={s.label} className="rounded-md border bg-background/60 px-2.5 py-2">
          <dt className="text-[11px] text-muted-foreground">{s.label}</dt>
          <dd className="font-mono text-base font-semibold tabular">{formatValue(s.value, s.unit)}</dd>
          {s.hint && <dd className="text-[11px] text-muted-foreground">{s.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}

function UiCard({ resource, compact, onNavigate }: { resource: UiResource; compact: boolean; onNavigate?: () => void }) {
  const spec: UiSpec = resource.spec
  const [asTable, setAsTable] = useState(false)
  const isChart = spec.kind === "chart"
  return (
    <figure
      data-agent-ui-resource={resource.uri}
      className="space-y-2 rounded-lg border bg-card p-2.5 text-card-foreground shadow-xs"
      aria-label={resource.text}
    >
      <figcaption className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{spec.title}</p>
          {spec.subtitle && <p className="text-[11px] text-muted-foreground">{spec.subtitle}</p>}
        </div>
        {isChart && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-pressed={asTable}
            aria-label={asTable ? "Show as chart" : "Show as table"}
            title={asTable ? "Show as chart" : "Show as table"}
            onClick={() => setAsTable((v) => !v)}
          >
            {asTable ? <BarChart3 /> : <Table2 />}
          </Button>
        )}
      </figcaption>
      {spec.kind === "stats" ? (
        <StatsView spec={spec} />
      ) : spec.kind === "table" ? (
        <TableView spec={spec} />
      ) : asTable ? (
        <TableView spec={chartAsTable(spec)} />
      ) : (
        <div role="img" aria-label={resource.text}>
          <ChartView spec={spec} compact={compact} />
        </div>
      )}
      {spec.link && (
        <Link to={spec.link} onClick={onNavigate} className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline">
          Open in TenderHub <ArrowUpRight className="size-3" />
        </Link>
      )}
    </figure>
  )
}

/** A chart that throws shows its text instead of taking the chat (or the page) down. */
class UiBoundary extends Component<{ fallback: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed) return <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">{this.props.fallback}</p>
    return this.props.children
  }
}

export function ChatUi({ items, compact = false, onNavigate }: { items: UiResource[]; compact?: boolean; onNavigate?: () => void }) {
  if (!items.length) return null
  return (
    <div className="space-y-2" data-chat-ui>
      {items.map((r) => (
        <UiBoundary key={r.uri} fallback={r.text}>
          <UiCard resource={r} compact={compact} onNavigate={onNavigate} />
        </UiBoundary>
      ))}
    </div>
  )
}
