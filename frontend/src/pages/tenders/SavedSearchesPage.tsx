import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Bell, BellOff, Play, Search, SearchCheck, Trash2 } from "lucide-react"
import { useNavigate } from "react-router"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { Guard } from "@/components/common/Guard"
import { PageHeader } from "@/components/common/PageHeader"
import { ErrorState, EmptyState, LoadingGrid } from "@/components/common/States"
import { VALUE_BANDS, bandFor, toSearchParams } from "@/components/tenders/filters"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { ApiError, http } from "@/lib/api"
import { formatDate, fromNow } from "@/lib/format"
import { useLabels } from "@/lib/queries"
import type { SavedSearch } from "@/lib/types"

const KEY = ["saved-searches"]

function useFilterSummary() {
  const { stateName, domainName, enumLabel } = useLabels()
  return (f: Record<string, unknown>): string[] => {
    const out: string[] = []
    const list = (k: string) => (Array.isArray(f[k]) ? (f[k] as string[]) : typeof f[k] === "string" && f[k] ? String(f[k]).split(",") : [])
    if (f.q) out.push(`“${String(f.q)}”`)
    const states = list("states")
    if (states.length) out.push(states.map(stateName).join(", "))
    const districts = list("districts")
    if (districts.length) out.push(districts.join(", "))
    const domains = list("domains")
    if (domains.length) out.push(domains.map(domainName).join(", "))
    const cats = list("categories")
    if (cats.length) out.push(cats.join(", "))
    const types = list("tender_types")
    if (types.length) out.push(types.map((t) => enumLabel("tender_types", t)).join(", "))
    const proc = list("procurement_categories")
    if (proc.length) out.push(proc.map((t) => enumLabel("procurement_categories", t)).join(", "))
    const statuses = list("statuses")
    if (statuses.length) out.push(statuses.map((s) => enumLabel("tender_statuses", s) || s).join(", "))
    const min = f.min_value === undefined || f.min_value === null ? null : Number(f.min_value)
    const max = f.max_value === undefined || f.max_value === null ? null : Number(f.max_value)
    if (min !== null || max !== null) out.push(VALUE_BANDS.find((b) => b.key === bandFor(min, max))?.label ?? "Custom value range")
    if (f.closing_from || f.closing_to) out.push(`Closing ${f.closing_from ? formatDate(String(f.closing_from)) : "…"} – ${f.closing_to ? formatDate(String(f.closing_to)) : "…"}`)
    if (f.emd_exempt) out.push("EMD exemption")
    if (f.mse_preference) out.push("MSE preference")
    return out
  }
}

function SavedSearchCard({ item }: { item: SavedSearch }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const summarize = useFilterSummary()
  const chips = summarize(item.filters)
  const patch = useMutation({
    mutationFn: (body: Partial<Pick<SavedSearch, "alert_enabled" | "alert_frequency" | "name">>) =>
      http.patch<SavedSearch>(`/saved-searches/${item.id}`, body),
    onMutate: async (body) => {
      await queryClient.cancelQueries({ queryKey: KEY })
      const prev = queryClient.getQueryData<SavedSearch[]>(KEY)
      queryClient.setQueryData<SavedSearch[]>(KEY, (old) => old?.map((s) => (s.id === item.id ? { ...s, ...body } : s)))
      return { prev }
    },
    onSuccess: (_d, body) => {
      if ("alert_enabled" in body) toast.success(body.alert_enabled ? "Alerts turned on" : "Alerts paused")
      else toast.success("Saved")
    },
    onError: (e, _b, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(KEY, ctx.prev)
      toast.error(e instanceof ApiError ? e.message : "Couldn't update the search")
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  })
  const remove = useMutation({
    mutationFn: () => http.del(`/saved-searches/${item.id}`),
    onSuccess: () => {
      toast.success(`Deleted "${item.name}"`)
      void queryClient.invalidateQueries({ queryKey: KEY })
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't delete the search"),
  })
  const run = () => navigate(`/tenders?${toSearchParams(item.filters).toString()}`)

  return (
    <Card className="card-hover relative overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-chart-5 to-saffron opacity-70" />
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="truncate">{item.name}</span>
          {item.new_matches > 0 && <Badge className="rounded-full tabular">{item.new_matches} new</Badge>}
        </CardTitle>
        <CardDescription>
          Saved {formatDate(item.created_at)}
          {item.last_alerted_at && ` · last alert ${fromNow(item.last_alerted_at)}`}
        </CardDescription>
        <CardAction>
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label={`Delete ${item.name}`} disabled={remove.isPending}>
                <Trash2 />
              </Button>
            }
            title={`Delete "${item.name}"?`}
            description="Alerts for this search stop too. This can't be undone."
            confirmLabel="Delete"
            destructive
            onConfirm={() => remove.mutateAsync()}
          />
        </CardAction>
      </CardHeader>
      <CardContent>
        {chips.length ? (
          <div className="flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <Badge key={c} variant="secondary" className="max-w-full truncate font-normal">
                {c}
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">All open tenders</p>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t">
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={item.alert_enabled}
              onCheckedChange={(v) => patch.mutate({ alert_enabled: v })}
              aria-label={`Alerts for ${item.name}`}
            />
            {item.alert_enabled ? <Bell className="size-4 text-primary" aria-hidden /> : <BellOff className="size-4 text-muted-foreground" aria-hidden />}
            <span>{item.alert_enabled ? "Alerts on" : "Alerts off"}</span>
          </label>
          {item.alert_enabled && (
            <Select value={item.alert_frequency} onValueChange={(v) => patch.mutate({ alert_frequency: v as SavedSearch["alert_frequency"] })}>
              <SelectTrigger size="sm" className="w-32" aria-label={`Alert frequency for ${item.name}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="instant">Instantly</SelectItem>
                <SelectItem value="daily">Daily digest</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>
        <Button size="sm" onClick={run}>
          <Play /> Run search
        </Button>
      </CardFooter>
    </Card>
  )
}

export default function SavedSearchesPage() {
  const navigate = useNavigate()
  const query = useQuery({ queryKey: KEY, queryFn: () => http.get<SavedSearch[]>("/saved-searches") })
  const items = query.data ?? []
  return (
    <Guard feature="saved_searches">
      <PageHeader
        eyebrow="Alerts"
        title="Saved searches"
        description="Re-run your searches in one click, and get alerted when new tenders match."
        actions={
          <Button onClick={() => navigate("/tenders")}>
            <Search /> New search
          </Button>
        }
      />
      {query.isLoading ? (
        <LoadingGrid rows={3} className="md:grid-cols-2 xl:grid-cols-3 [&>*]:h-48" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<SearchCheck />}
          title="No saved searches yet"
          description='Set up filters on Explore, then choose "Save search" to keep them here and get alerts.'
          action={
            <Button onClick={() => navigate("/tenders")}>
              <Search /> Explore tenders
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((s) => (
            <SavedSearchCard key={s.id} item={s} />
          ))}
        </div>
      )}
    </Guard>
  )
}
