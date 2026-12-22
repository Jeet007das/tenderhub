import { DynamicIcon, type IconName } from "lucide-react/dynamic"
import type { LucideProps } from "lucide-react"

/** Render a lucide icon by its kebab-case name (menus and domains store icon names as data). */
export function Icon({ name, ...props }: { name: string } & Omit<LucideProps, "ref">) {
  return <DynamicIcon name={(name || "circle") as IconName} fallback={() => <span className="inline-block size-4" />} {...props} />
}
