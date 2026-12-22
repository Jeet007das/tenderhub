import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useForm } from "react-hook-form"
import { describe, expect, it } from "vitest"

import type { TenderDetail } from "@/lib/types"
import { renderWithProviders } from "@/test/utils"

import { emptyBid, type BidFormValues } from "../bidSchema"
import { FinancialSection } from "../FinancialSection"

const tender = {
  eligibility: [],
  boq: [
    { line_no: 1, item_code: "A", description: "Desk", unit: "Nos", quantity: 10, estimated_rate: 2000, gst_pct: 18 },
    { line_no: 2, item_code: "B", description: "Chair", unit: "Nos", quantity: 20, estimated_rate: 500, gst_pct: 12 },
  ],
  emd_amount: 0,
  estimated_value: 40000,
} as unknown as TenderDetail

function Harness() {
  const form = useForm<BidFormValues>({ defaultValues: emptyBid(tender) })
  return <FinancialSection form={form} tender={tender} />
}

const text = (id: string) => screen.getByTestId(id).textContent?.replace(/\s/g, "")

describe("FinancialSection", () => {
  it("updates amounts, GST, total and the comparison to the estimate", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness />)
    expect(screen.getByText(/0 of 2 lines priced/)).toBeInTheDocument()
    await user.type(screen.getByLabelText("Rate for line 1: Desk"), "1800")
    await user.type(screen.getByLabelText("Rate for line 2: Chair"), "450")
    expect(text("bid-amount-0")).toBe("₹18,000.00")
    expect(text("bid-quoted")).toBe("₹27,000.00")
    expect(text("bid-gst")).toBe("₹4,320.00")
    expect(text("bid-total")).toBe("₹31,320.00")
    expect(screen.getByText(/2 of 2 lines priced/)).toBeInTheDocument()
    // Estimate with GST is 34,800, so 31,320 is 10% below.
    expect(screen.getByText(/below the estimate/)).toHaveTextContent("10.0%")
  })
})
