import { Award, BadgeCheck, Briefcase, Landmark, ListChecks, Scale } from "lucide-react"

import { EmptyState } from "@/components/common/States"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatNumber } from "@/lib/format"
import type { EligibilityCriterion, TenderDetail } from "@/lib/types"

const TYPE_META: Record<EligibilityCriterion["type"], { label: string; icon: typeof Landmark }> = {
  financial: { label: "Financial", icon: Landmark },
  technical: { label: "Technical", icon: Briefcase },
  legal: { label: "Legal and statutory", icon: Scale },
  other: { label: "Other", icon: ListChecks },
}

export function EligibilityTab({ tender }: { tender: TenderDetail }) {
  const thresholds = [
    { label: "Minimum average turnover", value: tender.min_turnover_cr !== null ? `₹${formatNumber(tender.min_turnover_cr)} Cr` : null, icon: Landmark },
    { label: "Minimum experience", value: tender.min_experience_years !== null ? `${tender.min_experience_years} years` : null, icon: Briefcase },
    { label: "Similar work value", value: tender.similar_work_value_cr !== null ? `₹${formatNumber(tender.similar_work_value_cr)} Cr` : null, icon: Award },
  ]
  const groups = (Object.keys(TYPE_META) as EligibilityCriterion["type"][])
    .map((type) => ({ type, items: tender.eligibility.filter((c) => c.type === type) }))
    .filter((g) => g.items.length)

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {thresholds.map((t) => (
          <Card key={t.label} size="sm" className="bg-gradient-to-br from-primary/5 to-transparent">
            <CardContent className="flex items-center gap-3">
              <div className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">
                <t.icon className="size-4" aria-hidden />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t.label}</p>
                <p className="font-heading text-lg font-semibold tabular">{t.value ?? "Not specified"}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {tender.mse_preference && <Badge variant="outline" className="border-success/30 text-success">MSE purchase preference</Badge>}
        {tender.startup_relaxation && <Badge variant="outline" className="border-info/30 text-info">Startup relaxation on experience and turnover</Badge>}
        {tender.emd_exempt_allowed && <Badge variant="outline" className="border-success/30 text-success">EMD exemption for eligible MSEs</Badge>}
      </div>
      {groups.length === 0 ? (
        <EmptyState icon={<ListChecks />} title="No eligibility criteria listed" description="Check the tender documents for the full qualification requirements." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map((g) => {
            const Meta = TYPE_META[g.type]
            return (
              <Card key={g.type}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Meta.icon className="size-4 text-primary" aria-hidden />
                    {Meta.label}
                    <span className="text-xs font-normal text-muted-foreground">({g.items.length})</span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    {g.items.map((c) => (
                      <li key={c.id} className="flex gap-3">
                        <BadgeCheck className={c.mandatory ? "mt-0.5 size-4 shrink-0 text-primary" : "mt-0.5 size-4 shrink-0 text-muted-foreground"} aria-hidden />
                        <div className="min-w-0 flex-1 text-sm">
                          <p>{c.description}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{c.mandatory ? "Mandatory" : "Desirable"}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
