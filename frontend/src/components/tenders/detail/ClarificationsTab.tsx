import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckCircle2, Clock, Globe, Lock, MessageCircleQuestion, Send } from "lucide-react"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { EmptyState, ErrorState, LoadingGrid } from "@/components/common/States"
import { SwitchField, TextareaField } from "@/components/forms/fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDateTime, fromNow } from "@/lib/format"
import type { Clarification, TenderDetail } from "@/lib/types"

const askSchema = z.object({ question: z.string().trim().min(10, "Ask a complete question (at least 10 characters)").max(2000) })
const answerSchema = z.object({ answer: z.string().trim().min(2, "Write an answer").max(4000), is_public: z.boolean() })

function errMsg(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

function AskForm({ tenderId }: { tenderId: string }) {
  const queryClient = useQueryClient()
  const form = useForm<z.infer<typeof askSchema>>({ resolver: zodResolver(askSchema), defaultValues: { question: "" } })
  const ask = useMutation({
    mutationFn: (v: z.infer<typeof askSchema>) => http.post<Clarification>(`/tenders/${tenderId}/clarifications`, v),
    onSuccess: () => {
      toast.success("Question sent to the buyer")
      form.reset()
      void queryClient.invalidateQueries({ queryKey: ["tender", tenderId, "clarifications"] })
    },
    onError: (e) => toast.error(errMsg(e, "Couldn't send your question")),
  })
  return (
    <Card className="bg-gradient-to-br from-primary/5 to-transparent">
      <CardHeader>
        <CardTitle className="text-base">Ask the buyer</CardTitle>
        <CardDescription>Your organisation stays anonymous to other bidders. The buyer may publish the answer for everyone.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={form.handleSubmit((v) => ask.mutate(v))} className="space-y-3">
          <TextareaField control={form.control} name="question" label="Your question" required placeholder="e.g. Can the bidder submit a consortium bid with a foreign OEM?" />
          <div className="flex justify-end">
            <Button type="submit" disabled={ask.isPending}>
              <Send /> {ask.isPending ? "Sending…" : "Send question"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function AnswerForm({ item, tenderId }: { item: Clarification; tenderId: string }) {
  const queryClient = useQueryClient()
  const form = useForm<z.infer<typeof answerSchema>>({
    resolver: zodResolver(answerSchema),
    defaultValues: { answer: "", is_public: true },
  })
  const answer = useMutation({
    mutationFn: (v: z.infer<typeof answerSchema>) => http.post<Clarification>(`/clarifications/${item.id}/answer`, v),
    onSuccess: () => {
      toast.success("Answer published")
      void queryClient.invalidateQueries({ queryKey: ["tender", tenderId, "clarifications"] })
    },
    onError: (e) => toast.error(errMsg(e, "Couldn't save the answer")),
  })
  return (
    <form onSubmit={form.handleSubmit((v) => answer.mutate(v))} className="mt-3 space-y-3 rounded-lg border border-dashed p-3">
      <TextareaField control={form.control} name="answer" label="Answer" required />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SwitchField control={form.control} name="is_public" label="Publish to all bidders" className="flex-1 border-0 p-0" />
        <Button type="submit" size="sm" disabled={answer.isPending}>
          <Send /> {answer.isPending ? "Saving…" : "Answer"}
        </Button>
      </div>
    </form>
  )
}

export function ClarificationsTab({ tender }: { tender: TenderDetail }) {
  const { can, feature, user } = useAuth()
  const [filter, setFilter] = useState<"all" | "open" | "answered">("all")
  const [now] = useState(() => Date.now())
  const query = useQuery({
    queryKey: ["tender", tender.id, "clarifications"],
    queryFn: () => http.get<Clarification[]>(`/tenders/${tender.id}/clarifications`),
    enabled: feature("clarifications"),
  })
  const isBuyer = can("clarification.answer") && user?.organization?.id === tender.buyer_org_id
  const askOpen =
    tender.status === "published" &&
    (!tender.clarification_end || new Date(tender.clarification_end).getTime() > now) &&
    (!tender.bid_submission_end || new Date(tender.bid_submission_end).getTime() > now)
  const items = (query.data ?? []).filter((c) => (filter === "open" ? !c.answer : filter === "answered" ? Boolean(c.answer) : true))

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {query.data ? `${query.data.length} question${query.data.length === 1 ? "" : "s"}` : "Questions and answers"}
          </p>
          <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as typeof filter)} aria-label="Filter clarifications">
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            <ToggleGroupItem value="open">Unanswered</ToggleGroupItem>
            <ToggleGroupItem value="answered">Answered</ToggleGroupItem>
          </ToggleGroup>
        </div>
        {query.isLoading ? (
          <LoadingGrid rows={3} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<MessageCircleQuestion />}
            title={filter === "all" ? "No questions yet" : "Nothing here"}
            description={filter === "all" ? "Questions from bidders and the buyer's answers appear here." : "Try another filter."}
          />
        ) : (
          <ul className="space-y-3">
            {items.map((c) => (
              <li key={c.id}>
                <Card size="sm">
                  <CardContent>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{c.asked_by_label}</span>
                      <span>· {fromNow(c.asked_at)}</span>
                      {c.mine && <Badge variant="secondary">You asked</Badge>}
                      {c.answer ? (
                        <Badge variant="outline" className="gap-1 border-success/30 text-success">
                          <CheckCircle2 className="size-3" /> Answered
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="gap-1 border-warning/40 text-warning-foreground dark:text-warning">
                          <Clock className="size-3" /> Awaiting answer
                        </Badge>
                      )}
                      {c.answer && (
                        <span className="inline-flex items-center gap-1">
                          {c.is_public ? <Globe className="size-3" /> : <Lock className="size-3" />}
                          {c.is_public ? "Public" : "Private"}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-sm font-medium">Q. {c.question}</p>
                    {c.answer && (
                      <div className="mt-3 rounded-lg border-l-4 border-primary/40 bg-muted/40 px-3 py-2 text-sm">
                        <p className="whitespace-pre-line">{c.answer}</p>
                        {c.answered_at && <p className="mt-1 text-xs text-muted-foreground">Answered {formatDateTime(c.answered_at)}</p>}
                      </div>
                    )}
                    {!c.answer && isBuyer && <AnswerForm item={c} tenderId={tender.id} />}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-3">
        {tender.buyer_org_id === null ? (
          <Card size="sm">
            <CardContent className="text-sm text-muted-foreground">
              This tender is listed from {tender.source_portal || "another portal"}: ask the buyer there.
            </CardContent>
          </Card>
        ) : (
          can("clarification.ask") && !isBuyer && askOpen && <AskForm tenderId={tender.id} />
        )}
        {tender.buyer_org_id !== null && can("clarification.ask") && !isBuyer && !askOpen && (
          <Card size="sm">
            <CardContent className="text-sm text-muted-foreground">The clarification window for this tender has closed.</CardContent>
          </Card>
        )}
        {tender.clarification_end && (
          <Card size="sm">
            <CardContent className="text-sm">
              <p className="text-xs text-muted-foreground">Clarifications close</p>
              <p className="font-medium">{formatDateTime(tender.clarification_end)}</p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
