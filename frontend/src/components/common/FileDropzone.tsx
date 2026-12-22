import { useRef, useState } from "react"
import { CheckCircle2, FileUp, Loader2, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ApiError, api } from "@/lib/api"
import { formatBytes } from "@/lib/format"
import type { DocumentKind, DocumentOut } from "@/lib/types"
import { cn } from "@/lib/utils"

interface Props {
  kind: DocumentKind
  linkedEntityType?: string
  linkedEntityId?: string
  accept?: string
  maxSizeMb?: number
  multiple?: boolean
  label?: string
  hint?: string
  onUploaded?: (doc: DocumentOut) => void
  className?: string
}

interface Item {
  name: string
  size: number
  state: "uploading" | "done" | "error"
  error?: string
}

/** Drag-and-drop upload to the document service (S3 or local storage behind it). */
export function FileDropzone({
  kind,
  linkedEntityType,
  linkedEntityId,
  accept = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg,.zip",
  maxSizeMb = 25,
  multiple = true,
  label = "Drop files here or browse",
  hint,
  onUploaded,
  className,
}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [items, setItems] = useState<Item[]>([])

  async function upload(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (file.size > maxSizeMb * 1024 * 1024) {
        toast.error(`${file.name} is larger than ${maxSizeMb} MB`)
        continue
      }
      setItems((prev) => [...prev, { name: file.name, size: file.size, state: "uploading" }])
      const form = new FormData()
      form.append("file", file)
      form.append("kind", kind)
      if (linkedEntityType) form.append("linked_entity_type", linkedEntityType)
      if (linkedEntityId) form.append("linked_entity_id", linkedEntityId)
      try {
        const doc = await api<DocumentOut>("/documents", { method: "POST", body: form })
        setItems((prev) => prev.map((i) => (i.name === file.name ? { ...i, state: "done" } : i)))
        onUploaded?.(doc)
      } catch (e) {
        const message = e instanceof ApiError ? e.message : "Upload failed"
        setItems((prev) => prev.map((i) => (i.name === file.name ? { ...i, state: "error", error: message } : i)))
        toast.error(message)
      }
    }
  }

  return (
    <div className={cn("space-y-3", className)}>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (e.dataTransfer.files.length) void upload(e.dataTransfer.files)
        }}
        className={cn(
          "flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors",
          dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-muted/40",
        )}
      >
        <div className="grid size-11 place-items-center rounded-full bg-primary/10 text-primary">
          <FileUp className="size-5" />
        </div>
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint ?? `${accept.replaceAll(",", ", ")} · up to ${maxSizeMb} MB`}</span>
      </button>
      <input
        ref={input}
        type="file"
        className="hidden"
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          if (e.target.files?.length) void upload(e.target.files)
          e.target.value = ""
        }}
      />
      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.name} className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
              {item.state === "uploading" && <Loader2 className="size-4 animate-spin text-primary" />}
              {item.state === "done" && <CheckCircle2 className="size-4 text-success" />}
              {item.state === "error" && <X className="size-4 text-destructive" />}
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{item.name}</p>
                {item.state === "uploading" ? (
                  <Progress value={66} className="mt-1 h-1" />
                ) : (
                  <p className="text-xs text-muted-foreground">{item.error ?? formatBytes(item.size)}</p>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setItems((prev) => prev.filter((i) => i !== item))}
                aria-label={`Remove ${item.name} from the list`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
