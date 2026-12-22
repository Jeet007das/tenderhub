import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiError, api, qs, tokenStore } from "./api"
import { jsonResponse } from "@/test/utils"

afterEach(() => {
  vi.unstubAllGlobals()
  tokenStore.set(null)
})

describe("qs", () => {
  it("joins arrays and drops empties", () => {
    expect(qs({ states: ["MH", "KA"], q: "", page: 2, x: undefined })).toBe("?states=MH%2CKA&page=2")
  })
})

describe("api", () => {
  it("refreshes once on 401 and retries with the new token", async () => {
    tokenStore.set("old", 900)
    const calls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push(`${init.method ?? "GET"} ${url} ${(init.headers as Record<string, string>)?.Authorization ?? ""}`)
        if (url === "/api/auth/refresh") return jsonResponse({ access_token: "new", token_type: "bearer", expires_in: 900, user: {} })
        if ((init.headers as Record<string, string>).Authorization === "Bearer old")
          return jsonResponse({ error: { code: "token_expired", message: "expired" } }, 401)
        return jsonResponse({ ok: true })
      }),
    )
    await expect(api("/me")).resolves.toEqual({ ok: true })
    expect(calls).toEqual(["GET /api/me Bearer old", "POST /api/auth/refresh ", "GET /api/me Bearer new"])
  })

  it("maps the error envelope to ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "feature_disabled", message: "Off", details: { feature: "ai_chat" }, request_id: "r1" } }, 403)),
    )
    const err = (await api("/ai/models").catch((e) => e)) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe("feature_disabled")
    expect(err.requestId).toBe("r1")
  })
})
