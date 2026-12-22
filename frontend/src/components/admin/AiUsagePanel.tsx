import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { MessageSquare, ThumbsUp, Users, Zap } from "lucide-react"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts"

import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { http } from "@/lib/api"
import { formatNumber, formatPct } from "@/lib/format"

import { Section } from "./bits"
import { MODEL_CATALOG } from "./constants"
import type { AiUsage } from "./types"
import { feedbackRatio } from "./utils"

const dayConfig = {
  messages: { label: "Messages", color: "var(--chart-1)" },
} satisfies ChartConfig
const tokenConfig = {
  input_tokens: { label: "Input tokens", color: "var(--chart-2)" },
  output_tokens: { label: "Output tokens", color: "var(--chart-4)" },
} satisfies ChartConfig
const MODEL_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"]

const modelLabel = (k: string) => MODEL_CATALOG.find((m) => m.key === k)?.label ?? k
const shortDate = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" })

export function AiUsagePanel() {
  const [days, setDays] = useState("30")
  const usage = useQuery({
    queryKey: ["admin", "ai-usage", days],
    queryFn: () => http.get<AiUsage>("/ai/admin/usage", { days }),
  })
  const u = usage.data
  const total = u?.by_day.reduce((n, d) => n + d.messages, 0) ?? 0
  const tokens = u?.by_day.reduce((n, d) => n + d.input_tokens + d.output_tokens, 0) ?? 0
  const ratio = u ? feedbackRatio(u.feedback) : null
  const modelConfig: ChartConfig = Object.fromEntries(
    (u?.by_model ?? []).map((m, i) => [m.model_key, { label: modelLabel(m.model_key), color: MODEL_COLORS[i % MODEL_COLORS.length] }]),
  )
  return (
    <section aria-labelledby="usage-title" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="usage-title" className="text-lg font-semibold tracking-tight">
            Usage
          </h2>
          <p className="text-sm text-muted-foreground">Assistant conversations across the platform.</p>
        </div>
        <ToggleGroup type="single" variant="outline" size="sm" value={days} onValueChange={(v) => v && setDays(v)} aria-label="Period">
          <ToggleGroupItem value="7">7 days</ToggleGroupItem>
          <ToggleGroupItem value="30">30 days</ToggleGroupItem>
          <ToggleGroupItem value="90">90 days</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {usage.isError ? (
        <ErrorState error={usage.error} onRetry={() => usage.refetch()} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Messages" value={formatNumber(total)} loading={usage.isLoading} icon={<MessageSquare />} />
            <StatCard label="Tokens" value={formatNumber(tokens)} loading={usage.isLoading} icon={<Zap />} tone="info" />
            <StatCard
              label="Helpful ratio"
              value={ratio == null ? "—" : formatPct(ratio * 100)}
              loading={usage.isLoading}
              icon={<ThumbsUp />}
              tone="success"
              hint={u ? `${u.feedback.up} up · ${u.feedback.down} down` : undefined}
            />
            <StatCard label="Top users" value={formatNumber(u?.top_users.length)} loading={usage.isLoading} icon={<Users />} tone="saffron" hint="In the top-users list" />
          </div>
          {usage.isLoading ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <Skeleton className="h-72 rounded-xl" />
              <Skeleton className="h-72 rounded-xl" />
            </div>
          ) : total === 0 ? (
            <EmptyState icon={<MessageSquare />} title="No conversations in this period" description="Usage appears here once people start chatting with the assistant." />
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <Section title="Messages per day">
                  <ChartContainer config={dayConfig} className="aspect-auto h-60 w-full">
                    <AreaChart data={u!.by_day} margin={{ left: 0, right: 8 }}>
                      <defs>
                        <linearGradient id="fill-messages" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--color-messages)" stopOpacity={0.4} />
                          <stop offset="95%" stopColor="var(--color-messages)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="date" tickLine={false} axisLine={false} tickFormatter={shortDate} minTickGap={24} />
                      <YAxis tickLine={false} axisLine={false} width={32} allowDecimals={false} />
                      <ChartTooltip content={<ChartTooltipContent labelFormatter={(v) => shortDate(String(v))} />} />
                      <Area dataKey="messages" type="monotone" stroke="var(--color-messages)" strokeWidth={2} fill="url(#fill-messages)" />
                    </AreaChart>
                  </ChartContainer>
                </Section>
                <Section title="Tokens per day">
                  <ChartContainer config={tokenConfig} className="aspect-auto h-60 w-full">
                    <BarChart data={u!.by_day} margin={{ left: 0, right: 8 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="date" tickLine={false} axisLine={false} tickFormatter={shortDate} minTickGap={24} />
                      <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v) => formatNumber(Number(v))} />
                      <ChartTooltip content={<ChartTooltipContent labelFormatter={(v) => shortDate(String(v))} />} />
                      <ChartLegend content={<ChartLegendContent />} />
                      <Bar dataKey="input_tokens" stackId="t" fill="var(--color-input_tokens)" />
                      <Bar dataKey="output_tokens" stackId="t" fill="var(--color-output_tokens)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ChartContainer>
                </Section>
              </div>
              <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
                <Section title="By model">
                  <div className="flex flex-col items-center gap-4 sm:flex-row">
                    <ChartContainer config={modelConfig} className="aspect-square h-44">
                      <PieChart>
                        <ChartTooltip content={<ChartTooltipContent nameKey="model_key" hideLabel />} />
                        <Pie data={u!.by_model} dataKey="messages" nameKey="model_key" innerRadius={44} strokeWidth={3}>
                          {u!.by_model.map((m) => (
                            <Cell key={m.model_key} fill={`var(--color-${m.model_key})`} />
                          ))}
                        </Pie>
                      </PieChart>
                    </ChartContainer>
                    <ul className="w-full space-y-2 text-sm">
                      {u!.by_model.map((m, i) => (
                        <li key={m.model_key} className="flex items-center gap-2">
                          <span className="size-2.5 rounded-sm" style={{ background: MODEL_COLORS[i % MODEL_COLORS.length] }} />
                          <span className="flex-1 truncate">{modelLabel(m.model_key)}</span>
                          <span className="tabular text-muted-foreground">{formatNumber(m.messages)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Section>
                <Section title="Top users" contentClassName="px-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">User</TableHead>
                        <TableHead className="w-1/3">Share</TableHead>
                        <TableHead className="pr-6 text-right">Messages</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {u!.top_users.map((x) => (
                        <TableRow key={x.user_id}>
                          <TableCell className="max-w-56 truncate pl-6">{x.email}</TableCell>
                          <TableCell>
                            <Progress value={(x.messages / Math.max(1, total)) * 100} className="h-1.5" />
                          </TableCell>
                          <TableCell className="pr-6 text-right tabular">{formatNumber(x.messages)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Section>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
