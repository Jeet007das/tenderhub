import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, CheckSquare, Gauge, ListChecks, RefreshCw, Sparkles, ThumbsDown, ThumbsUp, Wand2 } from "lucide-react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Link } from "react-router"
import { toast } from "sonner"

import { ErrorState, FeatureOff } from "@/components/common/States"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { fromNow } from "@/lib/format"
import { cn } from "@/lib/utils"

export interface TenderSummary {
  tender_id: string
  summary_md: string
  key_facts: { label: string; value: string }[]
  eligibility_matrix: { criterion: string; requirement: string; source: string }[]
  risks: string[]
  checklist: string[]
  model_key: string
  generated_at: string
  cached: boolean
}

export interface TenderFit {
  tender_id: string
  score: number
  verdict: "bid" | "consider" | "no_bid"
  reasons: string[]
  gaps: string[]
  model_key: string
  generated_at: string
}

const VERDICT = {
  bid: { label: "Go for it", className: "bg-success/15 text-success border-success/30", icon: ThumbsUp },
  consider: { label: "Worth considering", className: "bg-warning/15 text-warning-foreground dark:text-warning border-warning/30", icon: Gauge },
  no_bid: { label: "Probably skip", className: "bg-destructive/10 text-destructive border-destructive/20", icon: ThumbsDown },
} as const

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div
      className={cn(
        "space-y-3 text-sm leading-relaxed [&_a]:text-primary [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_h1]:font-heading [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:font-heading [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold [&_table]:w-full [&_table]:text-xs [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:bg-muted [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-5",
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
    </div>
  )
}

function ScoreRing({ score }: { score: number }) {
  const r = 34
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(100, score))
  const tone = pct >= 70 ? "var(--success)" : pct >= 45 ? "var(--warning)" : "var(--destructive)"
  return (
    <div className="relative size-24 shrink-0" role="img" aria-label={`Fit score ${pct} out of 100`}>
      <svg viewBox="0 0 80 80" className="size-full -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="var(--muted)" strokeWidth="8" />
        <circle cx="40" cy="40" r={r} fill="none" stroke={tone} strokeWidth="8" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (pct / 100) * c} className="transition-[stroke-dashoffset] duration-700" />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <span className="font-heading text-2xl font-bold tabular">{pct}</span>
      </div>
    </div>
  )
}

function FitCard({ tenderId }: { tenderId: string }) {
  const fit = useMutation({
    mutationFn: () => http.post<TenderFit>(`/ai/insights/tenders/${tenderId}/fit`),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't score your fit"),
  })
  const data = fit.data
  const verdict = data ? VERDICT[data.verdict] : null
  return (
    <Card className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-chart-5/10 via-transparent to-primary/10" />
      <CardHeader className="relative">
        <CardTitle className="flex items-center gap-2 text-base">
          <Gauge className="size-4 text-primary" /> Your fit
        </CardTitle>
        <CardDescription>Scored against your organisation profile: domains, states served, turnover, MSME status.</CardDescription>
        {data && (
          <CardAction>
            <Button variant="ghost" size="icon-sm" aria-label="Re-score fit" onClick={() => fit.mutate()} disabled={fit.isPending}>
              <RefreshCw className={cn(fit.isPending && "animate-spin")} />
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="relative">
        {fit.isPending ? (
          <div className="flex items-center gap-4">
            <Skeleton className="size-24 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          </div>
        ) : data && verdict ? (
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <ScoreRing score={data.score} />
              <div className="space-y-1">
                <Badge variant="outline" className={cn("gap-1", verdict.className)}>
                  <verdict.icon className="size-3" /> {verdict.label}
                </Badge>
                <p className="text-xs text-muted-foreground">
                  {data.model_key} · {fromNow(data.generated_at)}
                </p>
              </div>
            </div>
            {data.reasons.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-semibold text-success uppercase">Why it fits</p>
                <ul className="space-y-1 text-sm">
                  {data.reasons.map((r) => (
                    <li key={r} className="flex gap-2">
                      <ThumbsUp className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden /> {r}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.gaps.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-semibold text-destructive uppercase">Gaps to close</p>
                <ul className="space-y-1 text-sm">
                  {data.gaps.map((g) => (
                    <li key={g} className="flex gap-2">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden /> {g}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">Get a bid / no-bid recommendation with the reasons and the gaps to close.</p>
            <Button onClick={() => fit.mutate()}>
              <Wand2 /> Check my fit
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function AiInsightsTab({ tenderId }: { tenderId: string }) {
  const { can, feature } = useAuth()
  const queryClient = useQueryClient()
  const enabled = feature("ai_insights") && can("ai.insights")
  const key = ["ai", "insights", tenderId, "summary"]
  const summary = useQuery({
    queryKey: key,
    queryFn: () => http.post<TenderSummary>(`/ai/insights/tenders/${tenderId}/summary`),
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
  })
  const refresh = useMutation({
    mutationFn: () => http.post<TenderSummary>(`/ai/insights/tenders/${tenderId}/summary`, undefined, { refresh: true }),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data)
      toast.success("Summary regenerated")
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't regenerate the summary"),
  })

  if (!feature("ai_insights")) return <FeatureOff />
  if (!can("ai.insights")) {
    return <ErrorState error={new ApiError(403, "forbidden", "You don't have access to AI insights.")} />
  }
  const data = summary.data
  const loading = summary.isLoading || refresh.isPending

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-primary/10 to-transparent" />
          <CardHeader className="relative">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="size-4 text-primary" /> AI summary
            </CardTitle>
            <CardDescription>
              {data ? (
                <>
                  {data.model_key} · generated {fromNow(data.generated_at)}
                  {data.cached && " · cached"}
                </>
              ) : (
                "A plain-language brief of the tender, generated from its documents."
              )}
            </CardDescription>
            <CardAction className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => refresh.mutate()} disabled={loading}>
                <RefreshCw className={cn(refresh.isPending && "animate-spin")} /> Regenerate
              </Button>
              <Button asChild size="sm" variant="secondary">
                <Link to={`/assistant?tender=${tenderId}`}>
                  <Sparkles /> Ask a question
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="relative">
            {loading ? (
              <div className="space-y-2" aria-busy aria-label="Generating summary">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-5/6" />
                <Skeleton className="h-3 w-3/4" />
                <p className="pt-2 text-xs text-muted-foreground">Reading the tender documents… this can take a few seconds.</p>
              </div>
            ) : summary.isError ? (
              <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
            ) : data ? (
              <Markdown>{data.summary_md}</Markdown>
            ) : null}
          </CardContent>
        </Card>
        {data && data.eligibility_matrix.length > 0 && (
          <Card className="pb-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ListChecks className="size-4 text-primary" /> Eligibility matrix
              </CardTitle>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Criterion</TableHead>
                  <TableHead>Requirement</TableHead>
                  <TableHead>Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.eligibility_matrix.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium whitespace-normal">{r.criterion}</TableCell>
                    <TableCell className="whitespace-normal">{r.requirement}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.source}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </div>
      <div className="space-y-4">
        {can("bid.submit") && <FitCard tenderId={tenderId} />}
        {data && data.key_facts.length > 0 && (
          <Card size="sm">
            <CardHeader>
              <CardTitle className="text-sm">Key facts</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                {data.key_facts.map((f) => (
                  <div key={f.label} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd className="text-right font-medium">{f.value}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        )}
        {data && data.risks.length > 0 && (
          <Card size="sm" className="border-warning/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <AlertTriangle className="size-4 text-warning" /> Risks to watch
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1 pl-4 text-sm">
                {data.risks.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
        {data && data.checklist.length > 0 && (
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <CheckSquare className="size-4 text-primary" /> Bid checklist
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1.5 text-sm">
                {data.checklist.map((c) => (
                  <li key={c} className="flex gap-2">
                    <span aria-hidden className="mt-1 size-3 shrink-0 rounded-sm border-2 border-primary/50" />
                    {c}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
