import type { Role } from "@/lib/types"

/** Mirrors SYSTEM_ROLES in backend catalog.py; used only when /admin/roles can't be read. */
export const FALLBACK_ROLES: Role[] = [
  ["super_admin", "Super administrator", 100],
  ["admin", "Administrator", 90],
  ["procurement_officer", "Procurement officer", 50],
  ["evaluator", "Evaluator", 40],
  ["auditor", "Auditor", 35],
  ["bidder", "Bidder", 30],
  ["viewer", "Viewer", 10],
].map(([key, name, level]) => ({
  id: String(key),
  key: String(key),
  name: String(name),
  description: "",
  level: Number(level),
  is_system: true,
  permissions: [],
  user_count: 0,
}))

export const USER_STATUS: Record<string, { label: string; tone: "success" | "info" | "warning" | "danger" | "neutral" }> = {
  active: { label: "Active", tone: "success" },
  invited: { label: "Invited", tone: "info" },
  pending_verification: { label: "Pending verification", tone: "warning" },
  suspended: { label: "Suspended", tone: "danger" },
}

export const ORG_TYPES = [
  { value: "buyer", label: "Buyer (department)" },
  { value: "vendor", label: "Vendor (company)" },
  { value: "platform", label: "Platform" },
]

/** Display names for AI providers. */
export const PROVIDER_LABELS: Record<string, string> = { openai: "OpenAI", bedrock: "Bedrock", ollama: "Ollama", fake: "Test" }

/** Known model keys (contract §8). /api/ai/models only lists the enabled ones. */
export const MODEL_CATALOG: { key: string; label: string; provider: string; supports_tools: boolean }[] = [
  { key: "gpt-6-luna", label: "GPT-6 Luna", provider: "openai", supports_tools: true },
  { key: "gpt-6.2-sol", label: "GPT-6.2 Sol", provider: "openai", supports_tools: true },
  { key: "gpt-6.3-astra", label: "GPT-6.3 Astra", provider: "openai", supports_tools: true },
  { key: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", provider: "bedrock", supports_tools: true },
  { key: "mistral-large", label: "Mistral Large", provider: "bedrock", supports_tools: true },
  { key: "mistral-7b", label: "Mistral 7B Instruct", provider: "bedrock", supports_tools: false },
  { key: "qwen3-14b", label: "Qwen3 14B (local Ollama)", provider: "ollama", supports_tools: true },
]

/** Path prefixes a custom MCP tool may call, per service. The server enforces its own allow-list. */
export const TOOL_PATH_HINTS: Record<string, string[]> = {
  tender: ["/tenders/", "/metrics/", "/meta/", "/calendar", "/recommendations", "/bids/"],
  identity: ["/me", "/organizations/"],
  ai: ["/ai/search", "/ai/models"],
  notification: ["/notifications"],
  document: ["/documents"],
}

export const TOOL_SERVICES = Object.keys(TOOL_PATH_HINTS).map((s) => ({ value: s, label: s }))
