/** Helpers for the MCP tool input-schema editor. Pure, so they are unit-tested. */

export type JsonSchema = {
  type: "object"
  properties: Record<string, { type?: string; description?: string; [k: string]: unknown }>
  required?: string[]
  [k: string]: unknown
}

export const PARAM_TYPES = ["string", "integer", "number", "boolean", "array"] as const

export const EMPTY_SCHEMA: JsonSchema = { type: "object", properties: {}, required: [] }

export function parseSchema(text: string): { schema: JsonSchema | null; error: string | null } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { schema: null, error: `Invalid JSON: ${(e as Error).message}` }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { schema: null, error: "The schema must be a JSON object." }
  const s = raw as Record<string, unknown>
  if (s.type !== "object") return { schema: null, error: 'Top-level "type" must be "object".' }
  const props = s.properties ?? {}
  if (typeof props !== "object" || Array.isArray(props)) return { schema: null, error: '"properties" must be an object.' }
  for (const [k, v] of Object.entries(props as object)) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(k)) return { schema: null, error: `Property name "${k}" must be an identifier.` }
    if (!v || typeof v !== "object") return { schema: null, error: `Property "${k}" must be an object.` }
  }
  if (s.required !== undefined) {
    if (!Array.isArray(s.required) || s.required.some((r) => typeof r !== "string"))
      return { schema: null, error: '"required" must be an array of property names.' }
    const missing = (s.required as string[]).filter((r) => !(r in (props as object)))
    if (missing.length) return { schema: null, error: `"required" lists unknown properties: ${missing.join(", ")}.` }
  }
  return { schema: { ...s, properties: props } as JsonSchema, error: null }
}

export function addParam(schema: JsonSchema, p: { name: string; type: string; description: string; required: boolean }): JsonSchema {
  const prop: Record<string, unknown> = { type: p.type }
  if (p.description) prop.description = p.description
  if (p.type === "array") prop.items = { type: "string" }
  const required = new Set(schema.required ?? [])
  if (p.required) required.add(p.name)
  else required.delete(p.name)
  return { ...schema, properties: { ...schema.properties, [p.name]: prop }, required: [...required] }
}

export function removeParam(schema: JsonSchema, name: string): JsonSchema {
  const properties = { ...schema.properties }
  delete properties[name]
  return { ...schema, properties, required: (schema.required ?? []).filter((r) => r !== name) }
}

/** `{tender_id}` placeholders in a path template. */
export function pathParams(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)].map((m) => m[1])
}

/** A starter arguments object for the test runner. */
export function exampleArgs(schema: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const props = (schema?.properties ?? {}) as JsonSchema["properties"]
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(props)) {
    if (v.default !== undefined) out[k] = v.default
    else if (Array.isArray(v.enum) && v.enum.length) out[k] = v.enum[0]
    else if (v.type === "integer" || v.type === "number") out[k] = 0
    else if (v.type === "boolean") out[k] = false
    else if (v.type === "array") out[k] = []
    else out[k] = ""
  }
  return out
}
