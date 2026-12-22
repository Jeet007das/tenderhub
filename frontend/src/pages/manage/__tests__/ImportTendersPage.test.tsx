import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AUTH, mockApi, type Call } from "@/components/wizard/__tests__/mockApi"
import ImportTendersPage from "@/pages/manage/ImportTendersPage"
import { jsonResponse, renderWithProviders } from "@/test/utils"

vi.mock("@/lib/auth", async () => {
  const { AUTH } = await import("@/components/wizard/__tests__/mockApi")
  return { useAuth: () => AUTH }
})

const canAll = AUTH.can
afterEach(() => {
  vi.unstubAllGlobals()
  AUTH.can = canAll
})

const row = (over: Record<string, unknown>) => ({
  row: 2,
  reference_no: "PWD/1",
  title: "Construction of CC road",
  state_code: "MH",
  bid_submission_end: "2030-01-15T09:30:00Z",
  status: "published",
  action: "create",
  tender_id: null,
  errors: [],
  warnings: [],
  ...over,
})

const result = (dryRun: boolean) => ({
  dry_run: dryRun,
  mode: "listing",
  filename: "tenders.csv",
  columns: ["reference_no", "title", "buyer", "state", "bid_submission_end"],
  ignored_columns: ["Sl.No"],
  summary: { total: 3, valid: 2, errors: 1, create: 1, update: 1, unchanged: 0, warnings: 1 },
  rows: [
    row({ tender_id: dryRun ? null : "t-1" }),
    row({
      row: 3,
      reference_no: "OREDA/2",
      title: "Solar street lights",
      action: "update",
      tender_id: "t-2",
      warnings: [{ field: "district", message: "“Nowhere” isn't in our district list; kept as the city." }],
    }),
    row({ row: 4, reference_no: "PWD/1", title: "Repeated", action: "error", status: null, errors: [{ field: "reference_no", message: "Repeats row 2." }] }),
  ],
  batch_id: dryRun ? null : "b-1",
})

const csv = () => new File(["reference_no,title\nPWD/1,Road\n"], "tenders.csv", { type: "text/csv" })
const field = (c: Call, name: string) => (c.body as FormData).get(name)

describe("ImportTendersPage", () => {
  it("previews every row, filters errors, then imports listings", async () => {
    const api = mockApi({
      "GET /api/tenders/import/batches": [],
      "POST /api/tenders/import": (c: Call) => result(field(c, "dry_run") === "true"),
    })
    const user = userEvent.setup()
    renderWithProviders(<ImportTendersPage />, { route: "/manage/import" })

    expect(screen.getByRole("radio", { name: /listings from other portals/i })).toBeChecked()
    await user.type(screen.getByLabelText("Source portal"), "CPPP")
    await user.upload(screen.getByLabelText("CSV file to import"), csv())

    expect(await screen.findByText("Check the preview")).toBeInTheDocument()
    expect(screen.getByText("Sl.No")).toBeInTheDocument()
    expect(screen.getAllByTestId("import-row")).toHaveLength(3)
    expect(screen.getByText("Repeats row 2.")).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: /errors 1/i }))
    expect(screen.getAllByTestId("import-row")).toHaveLength(1)

    const preview = api.calls.find((c) => c.method === "POST")!
    expect(field(preview, "mode")).toBe("listing")
    expect(field(preview, "dry_run")).toBe("true")
    expect(field(preview, "source_portal")).toBe("CPPP")

    await user.click(screen.getByRole("button", { name: /import 2 tenders/i }))
    expect(await screen.findByText(/imported tenders\.csv/i)).toBeInTheDocument()
    const commit = api.calls.filter((c) => c.method === "POST").at(-1)!
    expect(field(commit, "dry_run")).toBe("false")
    expect(screen.getByRole("link", { name: "Construction of CC road" })).toHaveAttribute("href", "/tenders/t-1")
    expect(screen.getByRole("link", { name: /see them in explore/i })).toBeInTheDocument()
  })

  it("offers officers drafts only and explains missing columns", async () => {
    AUTH.can = ((perm: string | string[]) => perm !== "tender.manage_all") as typeof AUTH.can
    mockApi({
      "GET /api/tenders/import/batches": [
        { id: "b-1", filename: "nit-register.csv", mode: "draft", source_portal: null, created_by_name: "Asha Rao", total_rows: 4, created_count: 3, updated_count: 0, skipped_count: 1, created_at: "2026-12-20T10:00:00Z" },
      ],
      "POST /api/tenders/import": () =>
        jsonResponse(
          {
            error: {
              code: "missing_columns",
              message: "The file is missing required columns: title.",
              details: [{ field: "title", message: "Add a column named “Tender Title” or “Bid Title”" }],
              request_id: "r",
            },
          },
          422,
        ),
    })
    const user = userEvent.setup()
    renderWithProviders(<ImportTendersPage />, { route: "/manage/import" })

    expect(screen.getByRole("radio", { name: /listings from other portals/i })).toBeDisabled()
    expect(screen.getByRole("radio", { name: /our own tenders/i })).toBeChecked()
    expect(screen.queryByLabelText("Source portal")).not.toBeInTheDocument()
    const history = await screen.findByRole("list", { name: "Recent imports" })
    expect(within(history).getByText("nit-register.csv")).toBeInTheDocument()

    await user.upload(screen.getByLabelText("CSV file to import"), csv())
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("The file is missing required columns: title.")
    expect(alert).toHaveTextContent("Add a column named “Tender Title”")
  })

  it("refuses Excel files before uploading", async () => {
    const api = mockApi({ "GET /api/tenders/import/batches": [] })
    const user = userEvent.setup({ applyAccept: false })
    renderWithProviders(<ImportTendersPage />, { route: "/manage/import" })
    await user.upload(screen.getByLabelText("CSV file to import"), new File(["x"], "tenders.xlsx"))
    await waitFor(() => expect(api.calls.some((c) => c.method === "POST")).toBe(false))
    expect(screen.getByText("Drop a CSV file here")).toBeInTheDocument()
  })
})
