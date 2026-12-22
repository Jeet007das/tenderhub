import { fireEvent, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useForm } from "react-hook-form"
import { describe, expect, it } from "vitest"

import { renderWithProviders } from "@/test/utils"

import { BoqEditor } from "../BoqEditor"
import { emptyTender, type TenderFormValues } from "../schema"

function Harness({ estimate = 100_000 }: { estimate?: number }) {
  const form = useForm<TenderFormValues>({ defaultValues: emptyTender() })
  return <BoqEditor control={form.control} estimatedValue={estimate} />
}

const text = (id: string) => screen.getByTestId(id).textContent?.replace(/\s/g, "")

describe("BoqEditor", () => {
  it("computes line amounts, GST and the grand total as you type", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness />)
    await user.click(screen.getByRole("button", { name: /add line/i }))
    await user.type(screen.getByLabelText("Line 1 description"), "Excavation in soil")
    await user.type(screen.getByLabelText("Line 1 quantity"), "10")
    await user.type(screen.getByLabelText("Line 1 rate"), "250")
    expect(text("boq-amount-0")).toBe("₹2,500.00")
    expect(text("boq-subtotal")).toBe("₹2,500.00")
    expect(text("boq-gst")).toBe("₹450.00")
    expect(text("boq-total")).toBe("₹2,950.00")

    await user.click(screen.getByRole("button", { name: /add line/i }))
    await user.type(screen.getByLabelText("Line 2 quantity"), "4")
    await user.type(screen.getByLabelText("Line 2 rate"), "1000")
    const gst = screen.getByLabelText("Line 2 GST percent")
    await user.clear(gst)
    await user.type(gst, "12")
    expect(text("boq-subtotal")).toBe("₹6,500.00")
    expect(text("boq-gst")).toBe("₹930.00")
    expect(text("boq-total")).toBe("₹7,430.00")
  })

  it("removes and reorders lines", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness />)
    await user.click(screen.getByRole("button", { name: /add line/i }))
    await user.click(screen.getByRole("button", { name: /add line/i }))
    await user.type(screen.getByLabelText("Line 1 description"), "First")
    await user.type(screen.getByLabelText("Line 2 description"), "Second")
    await user.click(screen.getByRole("button", { name: "Move line 2 up" }))
    expect(screen.getByLabelText("Line 1 description")).toHaveValue("Second")
    await user.click(screen.getByRole("button", { name: "Remove line 1" }))
    expect(screen.getByLabelText("Line 1 description")).toHaveValue("First")
    expect(screen.queryByLabelText("Line 2 description")).not.toBeInTheDocument()
  })

  it("imports rows pasted from a spreadsheet", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness />)
    await user.click(screen.getByRole("button", { name: /paste from spreadsheet/i }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText("Spreadsheet rows"), {
      target: { value: "Code\tItem\tUnit\tQty\tRate\tGST\nC-1\tDesk\tNos\t10\t2,000\t18\nC-2\tChair\tNos\t20\t500\t12" },
    })
    expect(within(dialog).getByText(/2 lines found/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: /append 2 lines/i }))
    expect(screen.getByLabelText("Line 1 description")).toHaveValue("Desk")
    expect(screen.getByLabelText("Line 2 item code")).toHaveValue("C-2")
    // 20,000 + 10,000 = 30,000; GST 3,600 + 1,200 = 4,800
    expect(text("boq-total")).toBe("₹34,800.00")
  })

  it("imports TSV pasted straight onto the table", async () => {
    renderWithProviders(<Harness />)
    const table = screen.getByRole("table")
    fireEvent.paste(table, { clipboardData: { getData: () => "Cement\tBag\t100\t420" } })
    expect(await screen.findByDisplayValue("Cement")).toBeInTheDocument()
    expect(text("boq-subtotal")).toBe("₹42,000.00")
  })
})
