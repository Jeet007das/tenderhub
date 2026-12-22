import { useQuery } from "@tanstack/react-query"

import { http } from "@/lib/api"
import type { AiModel } from "@/lib/types"

import { chatKeys } from "./useChat"

export function useModels() {
  return useQuery({ queryKey: chatKeys.models, queryFn: () => http.get<AiModel[]>("/ai/models"), staleTime: 5 * 60_000, retry: false })
}

export function defaultModelKey(models?: AiModel[]): string | null {
  return models?.find((m) => m.is_default)?.key ?? models?.[0]?.key ?? null
}
