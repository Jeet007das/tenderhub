import { act, renderHook } from "@testing-library/react"
import { useForm } from "react-hook-form"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAutosave } from "../useAutosave"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup(save: (p: { title: string }) => Promise<unknown>, enabled = true) {
  return renderHook(() => {
    const form = useForm<{ title: string }>({ defaultValues: { title: "Supply of desks" } })
    const autosave = useAutosave({ form, enabled, toPayload: (v) => ({ title: v.title }), save, canSave: (v) => v.title.length >= 5, delay: 1000 })
    return { form, autosave }
  })
}

describe("useAutosave", () => {
  it("debounces changes into one save and skips unchanged payloads", async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = setup(save)
    act(() => result.current.autosave.markSaved())
    act(() => result.current.form.setValue("title", "Supply of desks and chairs"))
    act(() => result.current.form.setValue("title", "Supply of desks and benches"))
    expect(save).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ title: "Supply of desks and benches" })
    expect(result.current.autosave.status).toBe("saved")

    // Same values again: nothing to send.
    act(() => result.current.form.setValue("title", "Supply of desks and benches"))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("doesn't save invalid values or when disabled, and reports failures", async () => {
    const save = vi.fn().mockRejectedValue(new Error("boom"))
    const { result } = setup(save)
    act(() => result.current.form.setValue("title", "abc"))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(save).not.toHaveBeenCalled()

    act(() => result.current.form.setValue("title", "A valid title"))
    let ok = true
    await act(async () => {
      ok = await result.current.autosave.flush()
    })
    expect(ok).toBe(false)
    expect(result.current.autosave.status).toBe("error")

    const disabled = setup(save, false)
    act(() => disabled.result.current.form.setValue("title", "Another valid title"))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(save).toHaveBeenCalledTimes(1)
  })
})
