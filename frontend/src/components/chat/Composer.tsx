import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { ArrowUp, Square } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

const MAX = 4000

/** Message box: Enter sends, Shift+Enter adds a line; the send button turns into stop while streaming. */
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
        placeholder={placeholder}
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
