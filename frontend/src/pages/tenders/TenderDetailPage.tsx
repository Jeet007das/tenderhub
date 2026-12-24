import { useMutation, useQuery } from "@tanstack/react-query"
import {
  ArrowLeft,
  Building2,
  ClipboardCheck,
  ExternalLink,
  Eye,
  FileText,
  Gavel,
  Globe,
  IndianRupee,
  MapPin,
  MessageSquare,
  Pencil,
  Share2,
  Sparkles,
  Users,
} from "lucide-react"
import type { ReactNode } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"

import { Can } from "@/components/common/Guard"
import { ErrorState, EmptyState } from "@/components/common/States"
import { BidStatusBadge, TenderStatusBadge } from "@/components/common/StatusBadge"
import { DeadlineChip } from "@/components/tenders/DeadlineChip"
import { DomainGlyph } from "@/components/tenders/TenderCard"
import { WatchButton } from "@/components/tenders/WatchButton"
import { AiInsightsTab } from "@/components/tenders/detail/AiInsightsTab"
import { BoqTab } from "@/components/tenders/detail/BoqTab"
import { ClarificationsTab } from "@/components/tenders/detail/ClarificationsTab"
import { CorrigendaTab } from "@/components/tenders/detail/CorrigendaTab"
import { Countdown } from "@/components/tenders/detail/Countdown"
import { DocumentsTab } from "@/components/tenders/detail/DocumentsTab"
import { EligibilityTab } from "@/components/tenders/detail/EligibilityTab"
import { OverviewTab } from "@/components/tenders/detail/OverviewTab"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDateTime, formatINR, formatNumber } from "@/lib/format"
import type { BidDetail, TenderDetail } from "@/lib/types"

const TABS = ["overview", "eligibility", "boq", "documents", "corrigenda", "clarifications", "insights"] as const
type Tab = (typeof TABS)[number]

function DetailSkeleton() {
  return (
    <div className="space-y-6" aria-busy aria-label="Loading tender">
      <Skeleton className="h-56 w-full rounded-2xl" />
      <Skeleton className="h-9 w-2/3" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-72 lg:col-span-2" />
        <Skeleton className="h-72" />
      </div>
    </div>
  )
}

function Fact({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card/70 px-3 py-2.5 backdrop-blur">
      <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4">{icon}</div>
      <div className="min-w-0">
        <p className="text-[11px] text-muted-foreground">{label}</p>
        <p className="truncate font-heading font-semibold tabular">{value}</p>
      </div>
    </div>
  )
}

export default function TenderDetailPage() {
  const { id = "" } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { can, feature } = useAuth()
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "overview"

  const query = useQuery({
    queryKey: ["tender", id],
    queryFn: ({ signal }) => http.get<TenderDetail>(`/tenders/${id}`, undefined, signal),
    enabled: Boolean(id),
  })
  const prepareBid = useMutation({
    mutationFn: () => http.post<BidDetail>(`/tenders/${id}/bids`),
    onSuccess: (bid) => {
      toast.success("Draft bid created", { description: "Fill in the technical, financial and EMD sections." })
      navigate(`/bids/${bid.id}`)
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "conflict" && query.data?.viewer?.my_bid) {
        navigate(`/bids/${query.data.viewer.my_bid.id}`)
        return
      }
      toast.error(e instanceof ApiError ? e.message : "Couldn't start a bid")
    },
  })

  if (query.isLoading) return <DetailSkeleton />
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <EmptyState
          className="mt-10"
          icon={<FileText />}
          title="Tender not found"
          description="It may have been withdrawn, or you may not have access to it."
          action={
            <Button asChild variant="outline">
              <Link to="/tenders">Back to tenders</Link>
            </Button>
          }
        />
      )
    }
    return <ErrorState className="mt-6" error={query.error} onRetry={() => void query.refetch()} />
  }
  const t = query.data
  if (!t) return null
  const viewer = t.viewer
  const counts = t.counts ?? { bids: t.bid_count, clarifications: 0, watchers: 0, views: 0 }
  // A listing imported from another portal: bids, EMD and questions go through that portal.
  const external = t.buyer_org_id === null
  const portal = t.source_portal || "the source portal"

  const share = async () => {
    const url = window.location.href.split("?")[0]
    try {
      await navigator.clipboard.writeText(url)
      toast.success("Link copied")
    } catch {
      toast.error("Couldn't copy the link")
    }
  }

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-hero p-5 md:p-7">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <div className="relative space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" asChild className="-ml-2">
              <Link to="/tenders">
                <ArrowLeft /> Tenders
              </Link>
            </Button>
            <span className="font-mono text-xs text-muted-foreground">{t.reference_no}</span>
            {t.is_demo && <Badge variant="outline">Demo data</Badge>}
            {t.source === "import" && (
              <Badge variant="outline" className="gap-1 border-info/30 text-info">
                <Globe className="size-3" aria-hidden /> Imported · {t.source_portal || "CSV"}
              </Badge>
            )}
          </div>
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <TenderStatusBadge status={t.status} />
                {t.status === "published" && <DeadlineChip deadline={t.bid_submission_end} />}
                {viewer?.my_bid && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    Your bid: <BidStatusBadge status={viewer.my_bid.status} />
                  </span>
                )}
                {t.corrigenda.length > 0 && (
                  <Badge variant="outline" className="border-info/30 text-info">
                    {t.corrigenda.length} corrigend{t.corrigenda.length === 1 ? "um" : "a"}
                  </Badge>
                )}
              </div>
              <div className="flex items-start gap-3">
                <DomainGlyph domainKey={t.domain_key} className="mt-1 hidden size-12 sm:grid" />
                <div className="min-w-0">
                  <h1 className="font-heading text-2xl leading-tight font-bold tracking-tight md:text-3xl">{t.title}</h1>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="size-4" aria-hidden /> {t.buyer_org_name}
                    </span>
                    <Link to={`/states/${t.state_code}`} className="inline-flex items-center gap-1 hover:text-primary">
                      <MapPin className="size-4" aria-hidden /> {[t.district, t.state_name].filter(Boolean).join(", ")}
                    </Link>
                    <span>{t.domain_name}{t.category && ` · ${t.category}`}</span>
                  </p>
                </div>
              </div>
            </div>
            {t.status === "published" && <Countdown to={t.bid_submission_end} />}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Fact icon={<IndianRupee />} label="Estimated value" value={formatINR(t.estimated_value)} />
            <Fact icon={<Gavel />} label="EMD" value={t.emd_exempt_allowed ? `${formatINR(t.emd_amount)} · exemption allowed` : formatINR(t.emd_amount)} />
            <Fact icon={<FileText />} label="Bid submission closes" value={formatDateTime(t.bid_submission_end)} />
            <Fact
              icon={<Users />}
              label="Activity"
              value={
                <span className="flex gap-3 text-sm">
                  <span title="Bids">{formatNumber(counts.bids)} bids</span>
                  <span title="Watchers">{formatNumber(counts.watchers)} watching</span>
                  <span className="hidden items-center gap-1 2xl:inline-flex" title="Views">
                    <Eye className="size-3.5" aria-hidden />
                    {formatNumber(counts.views)}
                  </span>
                </span>
              }
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {viewer?.my_bid ? (
              <Button asChild>
                <Link to={`/bids/${viewer.my_bid.id}`}>
                  <ClipboardCheck /> Open my bid
                </Link>
              </Button>
            ) : (
              viewer?.can_bid && (
                <Button onClick={() => prepareBid.mutate()} disabled={prepareBid.isPending}>
                  <ClipboardCheck /> {prepareBid.isPending ? "Preparing…" : "Prepare bid"}
                </Button>
              )
            )}
            {external && t.source_url && (
              <Button asChild>
                <a href={t.source_url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink /> Open on {portal}
                </a>
              </Button>
            )}
            <WatchButton tenderId={t.id} watched={viewer?.is_watched ?? t.is_watched} variant="button" agent />
            {viewer?.can_edit && (
              <Button variant="outline" asChild>
                <Link to={`/manage/tenders/${t.id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </Button>
            )}
            {!external && viewer?.can_evaluate && ["closed", "under_evaluation", "awarded"].includes(t.status) && (
              <Button variant="outline" asChild>
                <Link to={`/evaluation/${t.id}`}>
                  <Gavel /> Evaluate
                </Link>
              </Button>
            )}
            <Can perm="ai.chat" feature="ai_chat">
              <Button variant="outline" asChild>
                <Link to={`/assistant?tender=${t.id}`}>
                  <Sparkles /> Ask AI
                </Link>
              </Button>
            </Can>
            <Button variant="ghost" onClick={() => void share()}>
              <Share2 /> Share
            </Button>
          </div>
          {external && (
            <p className="flex items-start gap-2 rounded-lg border border-info/25 bg-info/5 px-3 py-2 text-sm text-muted-foreground">
              <Globe className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
              <span>
                Listed from {portal}. Bids, EMD and questions go through {portal}; watch it here to be told when the
                dates or amounts change.
              </span>
            </p>
          )}
        </div>
      </section>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params)
          if (v === "overview") next.delete("tab")
          else next.set("tab", v)
          setParams(next, { replace: true })
        }}
      >
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList variant="line" className="w-max">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="eligibility">Eligibility</TabsTrigger>
            <TabsTrigger value="boq">
              BOQ <span className="text-xs text-muted-foreground tabular">{t.boq.length}</span>
            </TabsTrigger>
            <TabsTrigger value="documents">
              Documents <span className="text-xs text-muted-foreground tabular">{t.documents.length}</span>
            </TabsTrigger>
            <TabsTrigger value="corrigenda">
              Corrigenda <span className="text-xs text-muted-foreground tabular">{t.corrigenda.length}</span>
            </TabsTrigger>
            {feature("clarifications") && (
              <TabsTrigger value="clarifications">
                <MessageSquare /> Clarifications <span className="text-xs text-muted-foreground tabular">{counts.clarifications}</span>
              </TabsTrigger>
            )}
            {feature("ai_insights") && can("ai.insights") && (
              <TabsTrigger value="insights">
                <Sparkles className="text-primary" /> AI insights
              </TabsTrigger>
            )}
          </TabsList>
        </div>
        <TabsContent value="overview" className="pt-4">
          <OverviewTab tender={t} />
        </TabsContent>
        <TabsContent value="eligibility" className="pt-4">
          <EligibilityTab tender={t} />
        </TabsContent>
        <TabsContent value="boq" className="pt-4">
          <BoqTab items={t.boq} />
        </TabsContent>
        <TabsContent value="documents" className="pt-4">
          <DocumentsTab documents={t.documents} />
        </TabsContent>
        <TabsContent value="corrigenda" className="pt-4">
          <CorrigendaTab corrigenda={t.corrigenda} />
        </TabsContent>
        <TabsContent value="clarifications" className="pt-4">
          <ClarificationsTab tender={t} />
        </TabsContent>
        <TabsContent value="insights" className="pt-4">
          {tab === "insights" && <AiInsightsTab tenderId={t.id} />}
        </TabsContent>
      </Tabs>
    </div>
  )
}
