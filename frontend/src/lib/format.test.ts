import { describe, expect, it } from "vitest"

import { deadlineLabel, formatINR, initials } from "./format"

describe("formatINR", () => {
  it("uses crore and lakh", () => {
    expect(formatINR(125_000_000)).toBe("₹12.5 Cr")
    expect(formatINR(840_000)).toBe("₹8.4 L")
    expect(formatINR(45_000)).toBe("₹45,000")
    expect(formatINR(null)).toBe("—")
  })
})

describe("deadlineLabel", () => {
  it("flags urgent deadlines", () => {
    expect(deadlineLabel(new Date(Date.now() + 2 * 86_400_000 + 3_600_000).toISOString()).tone).toBe("danger")
    expect(deadlineLabel(new Date(Date.now() - 1000).toISOString()).text).toBe("Closed")
  })
})

describe("initials", () => {
  it("takes first and last", () => expect(initials("Rahul Vijay Deshmukh")).toBe("RD"))
})
