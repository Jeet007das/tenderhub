import { useMemo, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { PowerOff, Search, ToggleRight, Users } from "lucide-react"
import { toast } from "sonner"

import { useAgentAction } from "@/agent/registry"
import { adminKeys, useAssignableRoles, useFeatures } from "@/components/admin/hooks"
import { RolePicker } from "@/components/admin/RolePicker"
import { PageHeader } from "@/components/common/PageHeader"
import { StatCard } from "@/components/common/StatCard"
import { EmptyState, ErrorState } from "@/components/common/States"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDateTime, formatNumber, fromNow } from "@/lib/format"
import { qk } from "@/lib/queries"
import type { Feature } from "@/lib/types"
import { cn } from "@/lib/utils"

type FeaturePatch = Partial<Pick<Feature, "enabled" | "role_keys">>

export default function FeaturesPage() {
  const qc = useQueryClient()
  const { reloadUser } = useAuth()
  const features = useFeatures()
  const { all: roles } = useAssignableRoles()
  const [q, setQ] = useState("")
  const [confirm, setConfirm] = useState<Feature | null>(null)
  const list = features.data ?? []
  const grouped = useMemo(() => {
    const t = q.trim().toLowerCase()
    const map = new Map<string, Feature[]>()
    for (const f of features.data ?? []) {
      if (t && !`${f.name} ${f.key} ${f.description} ${f.module}`.toLowerCase().includes(t)) continue
      map.set(f.module, [...(map.get(f.module) ?? []), f])
    }
    return [...map.entries()]
  }, [features.data, q])

  const patch = useMutation({
    mutationFn: ({ key, body }: { key: string; body: FeaturePatch }) => http.patch<Feature>(`/admin/features/${key}`, body),
    onMutate: ({ key, body }) => {
      const prev = qc.getQueryData<Feature[]>(adminKeys.features)
      qc.setQueryData<Feature[]>(adminKeys.features, (d) => d?.map((f) => (f.key === key ? { ...f, ...body } : f)))
      return { prev }
    },
    onSuccess: (f, { body }) => {
      if (f?.key) qc.setQueryData<Feature[]>(adminKeys.features, (d) => d?.map((x) => (x.key === f.key ? f : x)))
      toast.success(
        "enabled" in body ? `${f?.name ?? "Feature"} ${body.enabled ? "enabled" : "disabled"}` : `Access updated for ${f?.name ?? "feature"}`,
      )
      void qc.invalidateQueries({ queryKey: qk.navigation })
      void reloadUser()
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(adminKeys.features, ctx.prev)
      toast.error(e instanceof ApiError ? e.message : "Couldn't update the feature")
    },
  })

  // The UI agent switches a feature with the same request (the chat asked the user to approve it first).
  useAgentAction("feature.toggle", async ({ key, enabled }) => {
    const f = list.find((x) => x.key === key)
    if (!f) return { ok: false, message: `No feature "${String(key)}". Features: ${list.map((x) => x.key).join(", ")}` }
    if (typeof enabled !== "boolean") return { ok: false, message: "Say whether to enable it (true) or disable it (false)." }
    if (f.enabled !== enabled) await patch.mutateAsync({ key: f.key, body: { enabled } })
    return { ok: true, detail: { key: f.key, enabled } }
  })

  const onToggle = (f: Feature, on: boolean) => {
    if (on) patch.mutate({ key: f.key, body: { enabled: true } })
    else setConfirm(f)
  }
  const enabled = list.filter((f) => f.enabled).length
  const restricted = list.filter((f) => f.role_keys.length > 0).length

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Features"
        description="Switch whole capabilities on or off, or limit them to certain roles. Changes reach every service within seconds."
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Enabled" value={`${formatNumber(enabled)} / ${formatNumber(list.length)}`} loading={features.isLoading} icon={<ToggleRight />} tone="success" />
        <StatCard label="Disabled" value={formatNumber(list.length - enabled)} loading={features.isLoading} icon={<PowerOff />} tone="danger" />
        <StatCard label="Role-restricted" value={formatNumber(restricted)} loading={features.isLoading} icon={<Users />} tone="info" />
      </div>
      <div className="relative mb-6 max-w-md">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search features" placeholder="Search features…" className="h-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {features.isError ? (
        <ErrorState error={features.error} onRetry={() => features.refetch()} />
      ) : features.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-44 rounded-xl" />
          ))}
        </div>
      ) : grouped.length === 0 ? (
        <EmptyState title="No features match" description="Try another search term." />
      ) : (
        <div className="space-y-8">
          {grouped.map(([module, items]) => (
            <section key={module} aria-labelledby={`mod-${module}`}>
              <div className="mb-3 flex items-center gap-2">
                <h2 id={`mod-${module}`} className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  {module}
                </h2>
                <Badge variant="secondary">{items.length}</Badge>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {items.map((f) => (
                  <Card key={f.key} data-testid={`feature-${f.key}`} className={cn("card-hover gap-0 transition-opacity", !f.enabled && "bg-muted/30")}>
                    <CardContent className="flex h-full flex-col gap-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold">{f.name}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">{f.key}</p>
                        </div>
                        <Switch
                          aria-label={`${f.enabled ? "Disable" : "Enable"} ${f.name}`}
                          checked={f.enabled}
                          onCheckedChange={(v) => onToggle(f, v)}
                          data-agent-action="feature.toggle"
                          data-agent-key={f.key}
                        />
                      </div>
                      <p className="flex-1 text-sm text-muted-foreground">{f.description}</p>
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium">Available to</p>
                        <RolePicker
                          roles={roles}
                          value={f.role_keys}
                          disabled={!f.enabled}
                          emptyLabel="All roles"
                          ariaLabel={`Roles for ${f.name}`}
                          onChange={(role_keys) => patch.mutate({ key: f.key, body: { role_keys } })}
                        />
                      </div>
                      <p className="border-t pt-2 text-[11px] text-muted-foreground" title={f.updated_at ? formatDateTime(f.updated_at) : undefined}>
                        {f.updated_at ? (
                          <>
                            Updated {fromNow(f.updated_at)}
                            {f.updated_by_email && <> by {f.updated_by_email}</>}
                          </>
                        ) : (
                          "Default setting"
                        )}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      <AlertDialog open={Boolean(confirm)} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disable {confirm?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Everyone loses access immediately, menu entries that depend on it disappear, and API calls return “feature disabled”. You can switch it back on at
              any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="destructive"
                onClick={() => {
                  if (confirm) patch.mutate({ key: confirm.key, body: { enabled: false } })
                  setConfirm(null)
                }}
              >
                Disable feature
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
