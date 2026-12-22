// Debounced autosave for draft forms (tenders and bids). It subscribes to form changes without
// re-rendering the page, skips saves that would send the same payload twice, and serialises
// requests so a slow PATCH never races a newer one.
import { useCallback, useEffect, useRef, useState } from "react"
import type { FieldValues, UseFormReturn } from "react-hook-form"

export type SaveStatus = "idle" | "saving" | "saved" | "error"

export interface AutosaveState {
  status: SaveStatus
  savedAt: Date | null
  error: unknown
  /** Save now (cancels the pending debounce). Resolves when the server has the latest values. */
  flush: () => Promise<boolean>
  /** Record values as already saved, e.g. after a load or a manual POST. */
  markSaved: () => void
}

export function useAutosave<TValues extends FieldValues, TPayload>({
  form,
  enabled,
  toPayload,
  save,
  canSave = () => true,
  delay = 1500,
}: {
  form: UseFormReturn<TValues>
  enabled: boolean
  toPayload: (values: TValues) => TPayload
  save: (payload: TPayload) => Promise<unknown>
  canSave?: (values: TValues) => boolean
  delay?: number
}): AutosaveState {
  const [status, setStatus] = useState<SaveStatus>("idle")
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const [error, setError] = useState<unknown>(null)
  const last = useRef<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const inflight = useRef<Promise<boolean> | null>(null)
  const pending = useRef(false)
  // Latest callbacks without re-subscribing on every render.
  const opts = useRef({ enabled, toPayload, save, canSave })
  useEffect(() => {
    opts.current = { enabled, toPayload, save, canSave }
  })

  const run = useCallback((): Promise<boolean> => {
    // A save is running: note that newer values are waiting and share its promise.
    if (inflight.current) {
      pending.current = true
      return inflight.current
    }
    const attempt = async (): Promise<boolean> => {
      const { enabled: on, toPayload: map, save: send, canSave: allowed } = opts.current
      if (!on) return true
      const values = form.getValues()
      if (!allowed(values)) return false
      const payload = map(values)
      const json = JSON.stringify(payload)
      if (json === last.current) return true
      setStatus("saving")
      try {
        await send(payload)
        last.current = json
        setSavedAt(new Date())
        setError(null)
        setStatus("saved")
        return true
      } catch (e) {
        setError(e)
        setStatus("error")
        return false
      }
    }
    const job = (async () => {
      let ok: boolean
      do {
        pending.current = false
        ok = await attempt()
      } while (pending.current)
      inflight.current = null
      return ok
    })()
    inflight.current = job
    return job
  }, [form])

  useEffect(() => {
    const sub = form.watch(() => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void run(), delay)
    })
    return () => {
      sub.unsubscribe()
      window.clearTimeout(timer.current)
    }
  }, [form, run, delay])

  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    return run()
  }, [run])

  const markSaved = useCallback(() => {
    last.current = JSON.stringify(opts.current.toPayload(form.getValues()))
  }, [form])

  return { status, savedAt, error, flush, markSaved }
}
