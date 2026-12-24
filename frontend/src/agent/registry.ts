// What the agent may touch on the page right now. Pages register their agent-enabled forms, named actions
// ("Save draft") and an optional view summary while they are mounted; unmounting removes them. The agent's
// executor only ever acts through these handles, so it uses the app's own forms, validation and handlers.
import { useEffect, useRef } from "react"
import type { FieldPath, FieldValues, UseFormReturn } from "react-hook-form"

export interface AgentFormHandle {
  id: string
  /** Field names the agent may set (others are skipped). */
  fields: readonly string[]
  /** Parent fields first: setting a parent can reset its dependants. */
  dependsOn: Record<string, string>
  getValues: () => Record<string, unknown>
  setValue: (name: string, value: unknown) => void
  validate: (names: string[]) => Promise<void>
  errors: () => Record<string, string>
  dirty: () => boolean
  /** True when the page saves changes by itself (no unsaved-changes risk on leaving). */
  autosaves: () => boolean
  step?: () => string | undefined
  /** Bring the given fields into view (e.g. switch the wizard to their step). */
  reveal?: (fields: string[]) => void
  /** Save now, for a form that saves by itself. Resolves true when the server has the values. */
  save?: () => Promise<boolean>
}

export interface AgentActionOutcome {
  ok: boolean
  path?: string
  detail?: unknown
  message?: string
}

export type AgentActionHandler = (args: Record<string, unknown>) => Promise<AgentActionOutcome> | AgentActionOutcome

export type AgentViewReader = () => Record<string, unknown> | undefined

type Listener = () => void

class AgentRegistry {
  private forms = new Map<string, AgentFormHandle>()
  private actions = new Map<string, AgentActionHandler>()
  private view: AgentViewReader | null = null
  private listeners = new Set<Listener>()

  private emit() {
    this.listeners.forEach((l) => l())
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  registerForm(handle: AgentFormHandle): () => void {
    this.forms.set(handle.id, handle)
    this.emit()
    return () => {
      if (this.forms.get(handle.id) === handle) {
        this.forms.delete(handle.id)
        this.emit()
      }
    }
  }

  registerAction(id: string, handler: AgentActionHandler): () => void {
    this.actions.set(id, handler)
    this.emit()
    return () => {
      if (this.actions.get(id) === handler) {
        this.actions.delete(id)
        this.emit()
      }
    }
  }

  registerView(reader: AgentViewReader): () => void {
    this.view = reader
    return () => {
      if (this.view === reader) this.view = null
    }
  }

  form(id: string): AgentFormHandle | undefined {
    return this.forms.get(id)
  }

  allForms(): AgentFormHandle[] {
    return [...this.forms.values()]
  }

  action(id: string): AgentActionHandler | undefined {
    return this.actions.get(id)
  }

  actionIds(): string[] {
    return [...this.actions.keys()].sort()
  }

  viewData(): Record<string, unknown> | undefined {
    try {
      return this.view?.() ?? undefined
    } catch {
      return undefined
    }
  }

  /** Wait until a form registers (e.g. after a navigation), up to `timeoutMs`. */
  waitForForm(id: string, timeoutMs = 8000): Promise<AgentFormHandle | undefined> {
    const found = this.forms.get(id)
    if (found) return Promise.resolve(found)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        off()
        resolve(this.forms.get(id))
      }, timeoutMs)
      const off = this.subscribe(() => {
        const handle = this.forms.get(id)
        if (handle) {
          clearTimeout(timer)
          off()
          resolve(handle)
        }
      })
    })
  }

  /** Tests only. */
  reset(): void {
    this.forms.clear()
    this.actions.clear()
    this.view = null
    this.emit()
  }
}

export const agentRegistry = new AgentRegistry()

/** Field errors by path: a table's row errors come out as eligibility.0.description, boq.2.quantity … */
export function collectErrors(path: string, error: unknown, out: Record<string, string>, depth = 0): void {
  if (!error || typeof error !== "object" || depth > 3 || Object.keys(out).length >= 40) return
  const message = (error as { message?: unknown }).message
  if (typeof message === "string" && message) {
    out[path] = message
    return
  }
  for (const [key, child] of Object.entries(error as Record<string, unknown>)) {
    if (key === "ref" || key === "type" || key === "types" || key === "root") continue
    collectErrors(`${path}.${key}`, child, out, depth + 1)
  }
}

/** Register a react-hook-form form for the agent while the component is mounted. */
export function useAgentForm<T extends FieldValues>(
  id: string,
  form: UseFormReturn<T>,
  opts: {
    fields: readonly string[]
    dependsOn?: Record<string, string>
    autosaves?: boolean
    step?: () => string | undefined
    reveal?: (fields: string[]) => void
    save?: () => Promise<boolean>
    enabled?: boolean
  },
): void {
  const latest = useRef(opts)
  useEffect(() => {
    latest.current = opts
  })
  const enabled = opts.enabled ?? true
  useEffect(() => {
    if (!enabled) return
    const fields = latest.current.fields
    const handle: AgentFormHandle = {
      id,
      fields,
      dependsOn: latest.current.dependsOn ?? {},
      getValues: () => form.getValues() as Record<string, unknown>,
      setValue: (name, value) =>
        form.setValue(name as FieldPath<T>, value as never, { shouldDirty: true, shouldTouch: true, shouldValidate: true }),
      validate: async (names) => {
        if (names.length) await form.trigger(names as FieldPath<T>[])
      },
      errors: () => {
        const out: Record<string, string> = {}
        for (const name of latest.current.fields) {
          const state = form.getFieldState(name as FieldPath<T>).error as unknown
          collectErrors(name, state, out)
        }
        return out
      },
      dirty: () => form.formState.isDirty,
      autosaves: () => Boolean(latest.current.autosaves),
      step: () => latest.current.step?.(),
      reveal: (names) => latest.current.reveal?.(names),
      save: () => latest.current.save?.() ?? Promise.resolve(true),
    }
    return agentRegistry.registerForm(handle)
  }, [id, form, enabled])
}

/** Register a named action (a button's job) for the agent while mounted. The latest handler is always used. */
export function useAgentAction(id: string, handler: AgentActionHandler, enabled = true): void {
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => {
    if (!enabled) return
    return agentRegistry.registerAction(id, (args) => latest.current(args))
  }, [id, enabled])
}

/** Register a summary of what the page shows (search results, record status) for the agent's read_view. */
export function useAgentView(reader: AgentViewReader): void {
  const latest = useRef(reader)
  useEffect(() => {
    latest.current = reader
  })
  useEffect(() => agentRegistry.registerView(() => latest.current()), [])
}
