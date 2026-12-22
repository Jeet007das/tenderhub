import { cn } from "@/lib/utils"

export const PASSWORD_RULES: { test: (p: string) => boolean; label: string }[] = [
  { test: (p) => p.length >= 10, label: "10+ characters" },
  { test: (p) => /[a-z]/.test(p) && /[A-Z]/.test(p), label: "Upper & lower case" },
  { test: (p) => /\d/.test(p), label: "A number" },
  { test: (p) => /[^A-Za-z0-9]/.test(p), label: "A symbol" },
]

export function passwordOk(p: string): boolean {
  return PASSWORD_RULES.every((r) => r.test(p))
}

export function PasswordStrength({ value }: { value: string }) {
  const passed = PASSWORD_RULES.filter((r) => r.test(value)).length
  const colors = ["bg-destructive", "bg-destructive", "bg-warning", "bg-info", "bg-success"]
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex gap-1">
        {PASSWORD_RULES.map((_, i) => (
          <div key={i} className={cn("h-1.5 flex-1 rounded-full bg-muted", i < passed && colors[passed])} />
        ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {PASSWORD_RULES.map((r) => (
          <li key={r.label} className={cn(r.test(value) ? "text-success" : "text-muted-foreground")}>
            {r.test(value) ? "✓" : "○"} {r.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
