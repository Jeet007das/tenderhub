import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react"
import { ArrowUp, Mic, Square, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import { useVoiceInput, type VoiceState } from "./useVoiceInput"

const MAX = 4000

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`

const LIVE: Record<VoiceState, string> = {
  idle: "",
  starting: "Starting the microphone.",
  recording: "Recording. Press stop when you have finished speaking.",
  transcribing: "Turning your question into text.",
}

/**
 * Message box: Enter sends, Shift+Enter adds a line; the send button turns into stop while streaming.
 * The microphone records a spoken question and puts its words in the box, to check before sending.
 */
export function Composer({
  onSend,
  onStop,
  streaming,
  disabled,
  placeholder = "Ask about tenders, eligibility, deadlines…",
  toolbar,
  autoFocus,
  compact,
}: {
  onSend: (text: string) => void
  onStop: () => void
  streaming: boolean
  disabled?: boolean
  placeholder?: string
  toolbar?: ReactNode
  autoFocus?: boolean
  compact?: boolean
}) {
  const id = useId()
  const [text, setText] = useState("")
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, compact ? 140 : 220)}px`
  }, [text, compact])

  const voice = useVoiceInput(
    useCallback((spoken: string) => {
      setText((prev) => (prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken).slice(0, MAX))
      requestAnimationFrame(() => {
        const el = ref.current
        if (!el) return
        el.focus()
        el.setSelectionRange(el.value.length, el.value.length)
      })
    }, []),
  )

  const submit = () => {
    const value = text.trim()
    if (!value || streaming || disabled) return
    onSend(value)
    setText("")
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="rounded-2xl border bg-card shadow-sm transition-shadow focus-within:border-primary/40 focus-within:shadow-md focus-within:shadow-primary/5"
    >
      <label htmlFor={id} className="sr-only">
        Message the assistant
      </label>
      <textarea
        id={id}
        ref={ref}
        name="message"
        rows={1}
        value={text}
        maxLength={MAX}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={
          voice.state === "recording"
            ? "Listening… press stop when you're done"
            : voice.state === "transcribing"
              ? "Turning your speech into text…"
              : placeholder
        }
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
        className={cn(
          "block w-full resize-none bg-transparent px-4 pt-3 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50",
          compact ? "min-h-11" : "min-h-14",
        )}
      />
      <div className="flex items-center gap-2 px-2 pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">{toolbar}</div>
        {text.length > MAX * 0.8 && <span className="text-xs text-muted-foreground tabular">{MAX - text.length}</span>}
        <span className="sr-only" aria-live="polite">
          {LIVE[voice.state]}
        </span>
        {voice.supported &&
          (voice.state === "recording" ? (
            <div className="flex items-center gap-1 rounded-full bg-destructive/10 py-0.5 pr-0.5 pl-2.5 text-xs font-medium text-destructive">
              <span className="relative flex size-2" aria-hidden>
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-destructive" />
              </span>
              <span className="mr-0.5 ml-1 tabular" aria-hidden>
                {clock(voice.seconds)}
              </span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={voice.cancel}
                aria-label="Cancel recording"
                className="rounded-full text-destructive hover:bg-destructive/15 hover:text-destructive"
              >
                <X />
              </Button>
              <Button type="button" size="icon-sm" variant="destructive" onClick={voice.stop} aria-label="Stop recording" className="rounded-full">
                <Square className="size-3 fill-current" />
              </Button>
            </div>
          ) : voice.state === "transcribing" ? (
            <span className="flex items-center gap-1.5 px-1.5 text-xs text-muted-foreground">
              <Spinner className="size-3.5" aria-label="Transcribing" />
              Transcribing…
            </span>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => void voice.start()}
                  disabled={disabled || voice.state === "starting"}
                  aria-label="Ask by voice"
                  className="rounded-full text-muted-foreground hover:text-foreground"
                >
                  <Mic />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Ask by voice</TooltipContent>
            </Tooltip>
          ))}
        {streaming ? (
          <Button type="button" size="icon-sm" variant="secondary" onClick={onStop} aria-label="Stop generating">
            <Square className="size-3 fill-current" />
          </Button>
        ) : (
          <Button type="submit" size="icon-sm" disabled={!text.trim() || disabled} aria-label="Send message" className="rounded-full">
            <ArrowUp />
          </Button>
        )}
      </div>
    </form>
  )
}
