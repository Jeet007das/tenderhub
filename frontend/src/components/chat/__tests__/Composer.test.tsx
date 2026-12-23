import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"

import { mockApi } from "@/components/wizard/__tests__/mockApi"
import { renderWithProviders } from "@/test/utils"

import { Composer } from "../Composer"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

/** A MediaRecorder that hands back one chunk of "audio" when stopped. */
class FakeRecorder {
  static isTypeSupported = (type: string) => type === "audio/webm;codecs=opus"
  state: "inactive" | "recording" = "inactive"
  mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null

  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? ""
  }

  start() {
    this.state = "recording"
  }

  stop() {
    this.state = "inactive"
    this.ondataavailable?.({ data: new Blob(["opus-frames"], { type: this.mimeType }) })
    this.onstop?.()
  }
}

let now = 0
const track = { stop: vi.fn() }
const getUserMedia = vi.fn()

beforeEach(() => {
  now = 1_000
  vi.spyOn(Date, "now").mockImplementation(() => now)
  vi.stubGlobal("MediaRecorder", FakeRecorder)
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [track] })
  track.stop.mockReset()
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, "mediaDevices")
})

function renderComposer() {
  const onSend = vi.fn()
  renderWithProviders(<Composer onSend={onSend} onStop={() => {}} streaming={false} />)
  return onSend
}

describe("Composer voice input", () => {
  it("records a question and puts the words in the box to check before sending", async () => {
    const api = mockApi({ "POST /api/ai/chat/transcribe": { text: "what is the EMD for road tenders?" } })
    vi.stubGlobal("fetch", api.fn)
    const user = userEvent.setup()
    const onSend = renderComposer()
    const box = screen.getByLabelText("Message the assistant")
    await user.type(box, "In Thane:")

    await user.click(screen.getByRole("button", { name: "Ask by voice" }))
    expect(await screen.findByRole("button", { name: "Stop recording" })).toBeInTheDocument()
    expect(box).toHaveAttribute("placeholder", "Listening… press stop when you're done")
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: true, noiseSuppression: true } })

    now += 3_000
    await user.click(screen.getByRole("button", { name: "Stop recording" }))

    await waitFor(() => expect(box).toHaveValue("In Thane: what is the EMD for road tenders?"))
    expect(track.stop).toHaveBeenCalled() // the microphone is released
    expect(onSend).not.toHaveBeenCalled() // the user sends it after checking
    const upload = api.calls.find((c) => c.path === "/api/ai/chat/transcribe")?.body as FormData
    const audio = upload.get("audio") as File
    expect(audio.name).toBe("question.webm")
    expect(audio.type).toBe("audio/webm;codecs=opus")
    expect(screen.getByRole("button", { name: "Ask by voice" })).toBeEnabled()
  })

  it("throws the recording away on cancel", async () => {
    const api = mockApi({})
    vi.stubGlobal("fetch", api.fn)
    const user = userEvent.setup()
    renderComposer()
    await user.click(screen.getByRole("button", { name: "Ask by voice" }))
    now += 3_000
    await user.click(await screen.findByRole("button", { name: "Cancel recording" }))

    expect(await screen.findByRole("button", { name: "Ask by voice" })).toBeInTheDocument()
    expect(track.stop).toHaveBeenCalled()
    expect(api.calls).toHaveLength(0)
  })

  it("explains a blocked microphone and a failed transcription", async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "NotAllowedError" }))
    const api = mockApi({
      "POST /api/ai/chat/transcribe": () =>
        new Response(JSON.stringify({ error: { code: "voice_unavailable", message: "Voice input is unavailable right now." } }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
    })
    vi.stubGlobal("fetch", api.fn)
    const user = userEvent.setup()
    renderComposer()

    await user.click(screen.getByRole("button", { name: "Ask by voice" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Microphone access is blocked")))

    await user.click(screen.getByRole("button", { name: "Ask by voice" }))
    now += 2_000
    await user.click(await screen.findByRole("button", { name: "Stop recording" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Voice input is unavailable right now."))
    expect(screen.getByLabelText("Message the assistant")).toHaveValue("")
  })

  it("hides the microphone where the browser can't record", () => {
    vi.stubGlobal("MediaRecorder", undefined)
    renderComposer()
    expect(screen.queryByRole("button", { name: "Ask by voice" })).not.toBeInTheDocument()
  })
})
