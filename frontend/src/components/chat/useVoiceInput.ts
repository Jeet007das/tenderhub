import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { api, ApiError } from "@/lib/api"

export type VoiceState = "idle" | "starting" | "recording" | "transcribing"

/** Longest recording; it stops by itself after this. */
export const MAX_SECONDS = 60
const MIN_MS = 600

// What the browser can record, best first: Chrome and Firefox record WebM/Opus, Safari MP4/AAC.
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]
const EXTENSIONS: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4" }

export function voiceSupported(): boolean {
  return typeof window !== "undefined" && typeof window.MediaRecorder === "function" && !!navigator.mediaDevices?.getUserMedia
}

function pickType(): string | undefined {
  return TYPES.find((t) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(t))
}

function micError(e: unknown): string {
  const name = (e as { name?: string })?.name
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Microphone access is blocked. Allow it for this site in your browser's settings to ask by voice."
  if (name === "NotFoundError") return "No microphone was found. Connect one, or type your question."
  return "The microphone couldn't be started. Try again, or type your question."
}

/**
 * Voice questions: record from the microphone, send the clip to /ai/chat/transcribe, and hand the words to
 * `onText` (the composer puts them in the message box to check before sending). Nothing is kept: the clip is
 * dropped once the words come back, and the microphone is released as soon as recording stops.
 */
export function useVoiceInput(onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle")
  const [seconds, setSeconds] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const chunks = useRef<Blob[]>([])
  const startedAt = useRef(0)
  const discard = useRef(false)
  const request = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const deliver = useRef(onText)

  useEffect(() => {
    deliver.current = onText
  }, [onText])

  const release = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    recorder.current = null
  }, [])

  const transcribe = useCallback(
    async (type: string) => {
      const elapsed = Date.now() - startedAt.current
      const blob = new Blob(chunks.current, { type })
      chunks.current = []
      release()
      if (discard.current || !mounted.current) {
        discard.current = false
        if (mounted.current) setState("idle")
        return
      }
      if (elapsed < MIN_MS || blob.size === 0) {
        setState("idle")
        toast("Keep recording while you speak, then press stop.")
        return
      }
      setState("transcribing")
      const form = new FormData()
      const base = type.split(";", 1)[0]
      form.append("audio", blob, `question.${EXTENSIONS[base] ?? "webm"}`)
      const controller = new AbortController()
      request.current = controller
      try {
        const { text } = await api<{ text: string }>("/ai/chat/transcribe", {
          method: "POST",
          body: form,
          signal: controller.signal,
        })
        if (mounted.current && text.trim()) deliver.current(text.trim())
      } catch (e) {
        if ((e as Error).name !== "AbortError" && mounted.current)
          toast.error(e instanceof ApiError ? e.message : "Couldn't turn the recording into text. Try again, or type your question.")
      } finally {
        request.current = null
        if (mounted.current) setState("idle")
      }
    },
    [release],
  )

  const start = useCallback(async () => {
    if (state !== "idle" || !voiceSupported()) return
    setState("starting")
    let media: MediaStream
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      if (mounted.current) setState("idle")
      toast.error(micError(e))
      return
    }
    if (!mounted.current) {
      media.getTracks().forEach((track) => track.stop())
      return
    }
    const preferred = pickType()
    let rec: MediaRecorder
    try {
      rec = new MediaRecorder(media, preferred ? { mimeType: preferred } : undefined)
    } catch {
      media.getTracks().forEach((track) => track.stop())
      setState("idle")
      toast.error("This browser can't record audio. Type your question instead.")
      return
    }
    stream.current = media
    recorder.current = rec
    chunks.current = []
    discard.current = false
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.current.push(e.data)
    }
    rec.onstop = () => void transcribe(rec.mimeType || preferred || "audio/webm")
    rec.start()
    startedAt.current = Date.now()
    setSeconds(0)
    setState("recording")
  }, [state, transcribe])

  /** Stop and turn the recording into text. */
  const stop = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop()
  }, [])

  /** Stop and throw the recording away. */
  const cancel = useCallback(() => {
    discard.current = true
    if (recorder.current?.state === "recording") recorder.current.stop()
    else release()
    request.current?.abort()
  }, [release])

  // The clock, and the automatic stop at the time limit.
  useEffect(() => {
    if (state !== "recording") return
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt.current) / 1000)
      setSeconds(elapsed)
      if (elapsed >= MAX_SECONDS) stop()
    }, 250)
    return () => window.clearInterval(timer)
  }, [state, stop])

  // Leaving the page (or closing the assistant) stops the microphone and drops any recording.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      discard.current = true
      if (recorder.current?.state === "recording") recorder.current.stop()
      stream.current?.getTracks().forEach((track) => track.stop())
      request.current?.abort()
    }
  }, [])

  return { supported: voiceSupported(), state, seconds, start, stop, cancel }
}
