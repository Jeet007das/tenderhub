import { useState } from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"

import { JsonDiff } from "../JsonDiff"
import { SchemaEditor } from "../SchemaEditor"

describe("JsonDiff", () => {
  it("highlights changed keys and counts them", () => {
    const { container } = render(<JsonDiff before={{ name: "Old", level: 10, same: true }} after={{ name: "New", level: 10, same: true, extra: 1 }} />)
    expect(screen.getByText("2 of 4 fields changed")).toBeInTheDocument()
    expect(container.querySelector('[data-change="changed"]')).toHaveTextContent("name")
    expect(container.querySelector('[data-change="added"]')).toHaveTextContent("extra")
    expect(container.querySelectorAll('[data-change="same"]')).toHaveLength(2)
  })
  it("says so when nothing was recorded", () => {
    render(<JsonDiff before={null} after={null} />)
    expect(screen.getByText(/No field-level changes/)).toBeInTheDocument()
  })
})

function Harness({ initial }: { initial: string }) {
  const [v, setV] = useState(initial)
  return (
    <>
      <SchemaEditor value={v} onChange={setV} />
      <pre data-testid="value">{v}</pre>
    </>
  )
}

describe("SchemaEditor", () => {
  it("shows live validation errors", async () => {
    render(<Harness initial='{"type":"object","properties":{}}' />)
    expect(screen.getByRole("status")).toHaveTextContent("Valid schema · 0 parameter(s)")
    const area = screen.getByLabelText("Input schema (JSON)")
    await userEvent.clear(area)
    await userEvent.type(area, "{{")
    expect(screen.getByRole("status")).toHaveTextContent(/Invalid JSON/)
    expect(area).toHaveAttribute("aria-invalid", "true")
  })
  it("adds a parameter through the builder", async () => {
    render(<Harness initial='{"type":"object","properties":{}}' />)
    await userEvent.type(screen.getByLabelText("Parameter name"), "state_code")
    await userEvent.type(screen.getByLabelText("Parameter description"), "Two-letter code")
    await userEvent.click(screen.getByRole("checkbox"))
    await userEvent.click(screen.getByRole("button", { name: /Add/ }))
    const value = JSON.parse(screen.getByTestId("value").textContent!)
    expect(value.properties.state_code).toEqual({ type: "string", description: "Two-letter code" })
    expect(value.required).toEqual(["state_code"])
    expect(screen.getByRole("status")).toHaveTextContent("1 parameter(s)")
  })
})
