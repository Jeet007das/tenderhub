import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { Button } from "@/components/ui/button"
import { mockApi, type Call } from "@/components/wizard/__tests__/mockApi"
import type { MemoryItem, MemoryState } from "@/lib/types"
import { renderWithProviders } from "@/test/utils"

import { MemoryDialog } from "../MemoryDialog"

afterEach(() => vi.unstubAllGlobals())

const item = (id: string, content: string, source: MemoryItem["source"] = "chat"): MemoryItem => ({
  id,
  content,
  source,
  session_id: null,
  created_at: "2026-12-23T10:00:00Z",
  updated_at: "2026-12-23T10:00:00Z",
})

function setup(state: Partial<MemoryState> = {}) {
  let current: MemoryState = {
    enabled: true,
    available: true,
    limit: 50,
    items: [item("m-1", "Bids on road works in Maharashtra."), item("m-2", "Prefers short answers.", "manual")],
    ...state,
  }
  const api = mockApi({
    "GET /api/ai/memory": () => current,
    "PUT /api/ai/memory/settings": ({ body }: Call) => {
      current = { ...current, enabled: (body as { enabled: boolean }).enabled }
      return { enabled: current.enabled }
    },
    "POST /api/ai/memory": ({ body }: Call) => {
      const added = item("m-3", (body as { content: string }).content, "manual")
      current = { ...current, items: [added, ...current.items] }
      return added
    },
    "PATCH /api/ai/memory/:id": ({ path, body }: Call) => {
      const id = path.split("/").pop()!
      current = { ...current, items: current.items.map((m) => (m.id === id ? { ...m, content: (body as { content: string }).content } : m)) }
      return current.items.find((m) => m.id === id)
    },
    "DELETE /api/ai/memory/:id": ({ path }: Call) => {
      current = { ...current, items: current.items.filter((m) => m.id !== path.split("/").pop()) }
      return null
    },
    "DELETE /api/ai/memory": () => {
      current = { ...current, items: [] }
      return null
    },
  })
  renderWithProviders(<MemoryDialog trigger={<Button>Memory</Button>} />)
  return api
}

describe("MemoryDialog", () => {
  it("shows what is remembered and lets the user add, edit and delete", async () => {
    const api = setup()
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Memory" }))

    const list = await screen.findByRole("list", { name: "Saved memories" })
    expect(within(list).getByText("Bids on road works in Maharashtra.")).toBeInTheDocument()
    expect(within(list).getByText(/Learned from a chat/)).toBeInTheDocument()
    expect(within(list).getByText(/Added by you/)).toBeInTheDocument()
    expect(screen.getByText("2 of 50 saved")).toBeInTheDocument()

    await user.type(screen.getByLabelText("Something to remember"), "We are an MSE")
    await user.click(screen.getByRole("button", { name: "Add" }))
    expect(await within(list).findByText("We are an MSE")).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ content: "We are an MSE" })

    await user.click(screen.getByRole("button", { name: "Edit “Prefers short answers.”" }))
    const box = screen.getByLabelText("Edit memory")
    await user.clear(box)
    await user.type(box, "Prefers answers in Hindi.{Enter}")
    expect(await within(list).findByText("Prefers answers in Hindi.")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Delete “Bids on road works in Maharashtra.”" }))
    await waitFor(() => expect(within(list).queryByText("Bids on road works in Maharashtra.")).not.toBeInTheDocument())
    expect(api.calls.some((c) => c.method === "DELETE" && c.path === "/api/ai/memory/m-1")).toBe(true)
  })

  it("switches memory off and forgets everything after confirming", async () => {
    const api = setup()
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Memory" }))

    const toggle = await screen.findByRole("switch", { name: "Remember things about me" })
    expect(toggle).toBeChecked()
    await user.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
    expect(screen.getByText("Off: nothing is saved or used.")).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ enabled: false })

    await user.click(screen.getByRole("button", { name: "Forget everything" }))
    const confirm = await screen.findByRole("alertdialog")
    await user.click(within(confirm).getByRole("button", { name: "Forget everything" }))
    expect(await screen.findByText(/Nothing saved yet/)).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === "DELETE" && c.path === "/api/ai/memory")).toBe(true)
  })

  it("says when an administrator has turned memory off", async () => {
    setup({ available: false, items: [] })
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Memory" }))
    expect(await screen.findByText(/administrator has turned memory off/)).toBeInTheDocument()
  })
})
