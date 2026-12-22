// Admin-only response shapes that src/lib/types.ts doesn't cover (docs/API_CONTRACT.md §2, §7, §8, §9).

export interface ServiceHealth {
  name: string
  url: string
  status: "up" | "down"
  latency_ms: number | null
  checks: Record<string, boolean> | null
}

export interface SystemHealth {
  services: ServiceHealth[]
}

export interface AiSettings {
  default_model_key: string
  enabled_model_keys: string[]
  temperature: number
  max_tokens: number
  top_k: number
  allow_general_questions: boolean
  system_prompt_extra: string | null
}

export interface AiUsage {
  by_day: { date: string; messages: number; input_tokens: number; output_tokens: number }[]
  by_model: { model_key: string; messages: number }[]
  top_users: { user_id: string; email: string; messages: number }[]
  feedback: { up: number; down: number }
}

export interface ConnectionInfo {
  mcp_url: string
  claude_desktop_config: unknown
  claude_code_command: string
}

export interface ToolTestResult {
  ok: boolean
  result: unknown
  duration_ms: number
}

export interface ImportResult {
  created: number
  updated: number
  errors: { name?: string; message: string }[] | string[]
}

export interface AuditFacets {
  actions: string[]
  entity_types: string[]
}

export interface OrgLookup {
  id: string
  name: string
  type: "platform" | "buyer" | "vendor"
  state_code: string | null
}
