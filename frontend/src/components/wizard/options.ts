import { useMemo } from "react"

import type { Choice } from "@/components/forms/fields"
import { useDomains, useEnums, useStates } from "@/lib/queries"
import type { Enums, Option } from "@/lib/types"

import { FALLBACK_OPTIONS } from "./schema"

/** Enum options from /meta/enums, falling back to built-in lists while it loads or if it fails. */
export function useEnumOptions() {
  const enums = useEnums().data
  return useMemo(() => {
    const pick = (key: keyof Enums & string): Choice[] => {
      const list: Option[] | undefined = enums?.[key]?.length ? enums[key] : FALLBACK_OPTIONS[key]
      return (list ?? []).map((o) => ({ value: o.value, label: o.label }))
    }
    return {
      procurementCategories: pick("procurement_categories"),
      tenderTypes: pick("tender_types"),
      formsOfContract: pick("forms_of_contract"),
      miiClasses: pick("mii_classes"),
    }
  }, [enums])
}

export function useStateOptions(stateCode?: string | null) {
  const { data: states = [], isLoading } = useStates()
  return useMemo(() => {
    const stateOptions: Choice[] = states.map((s) => ({
      value: s.code,
      label: s.name,
      hint: `${s.kind === "ut" ? "Union territory" : "State"} · ${s.region}`,
    }))
    const current = states.find((s) => s.code === stateCode)
    const districtOptions: Choice[] = (current?.districts ?? []).map((d) => ({ value: d, label: d }))
    return { stateOptions, districtOptions, loading: isLoading, stateName: current?.name }
  }, [states, stateCode, isLoading])
}

export function useDomainOptions(domainKey?: string | null) {
  const { data: domains = [], isLoading } = useDomains()
  return useMemo(() => {
    const domainOptions: Choice[] = domains.map((d) => ({ value: d.key, label: d.name }))
    const current = domains.find((d) => d.key === domainKey)
    const categoryOptions: Choice[] = (current?.categories ?? []).map((c) => ({ value: c, label: c }))
    return { domainOptions, categoryOptions, loading: isLoading, domainName: current?.name }
  }, [domains, domainKey, isLoading])
}
