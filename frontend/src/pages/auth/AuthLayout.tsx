import type { ReactNode } from "react"
import { BarChart3, Bot, ShieldCheck } from "lucide-react"
import { Link } from "react-router"

import { BrandMark, BrandName } from "@/components/layout/Brand"
import { ThemeToggle } from "@/components/layout/ThemeToggle"

// Decorative India tile map (same grid the Statewise explorer uses). Codes at [x, y].
const TILES: [string, number, number][] = [
  ["JK", 2, 0], ["LA", 3, 0], ["CH", 0, 1], ["PB", 1, 1], ["HP", 2, 1], ["UK", 3, 1], ["AR", 8, 1],
  ["RJ", 0, 2], ["HR", 1, 2], ["DL", 2, 2], ["UP", 3, 2], ["BR", 4, 2], ["SK", 5, 2], ["AS", 7, 2], ["NL", 8, 2],
  ["GJ", 0, 3], ["MP", 1, 3], ["CG", 2, 3], ["JH", 3, 3], ["WB", 4, 3], ["ML", 6, 3], ["MN", 8, 3],
  ["DH", 0, 4], ["MH", 1, 4], ["TG", 2, 4], ["OD", 3, 4], ["TR", 6, 4], ["MZ", 7, 4],
  ["GA", 0, 5], ["KA", 1, 5], ["AP", 2, 5],
  ["LD", 0, 6], ["KL", 1, 6], ["TN", 2, 6], ["PY", 3, 6], ["AN", 4, 6],
]
const HOT = new Set(["MH", "UP", "KA", "TN", "GJ", "DL", "WB", "TG"])

function TileMap() {
  return (
    <div className="grid w-fit grid-cols-9 gap-1.5" aria-hidden>
      {Array.from({ length: 63 }, (_, i) => {
        const x = i % 9
        const y = Math.floor(i / 9)
        const tile = TILES.find((t) => t[1] === x && t[2] === y)
        if (!tile) return <div key={i} className="size-9" />
        return (
          <div
            key={i}
            className={
              "grid size-9 place-items-center rounded-md text-[10px] font-bold transition-transform hover:scale-110 " +
              (HOT.has(tile[0]) ? "bg-saffron/90 text-saffron-foreground shadow-lg shadow-saffron/30" : "bg-white/12 text-white/80 ring-1 ring-white/15")
            }
          >
            {tile[0]}
          </div>
        )
      })}
    </div>
  )
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-auth p-10 text-white lg:flex lg:flex-col">
        <div className="absolute inset-0 bg-grid opacity-60" />
        <div className="relative flex items-center gap-3">
          <BrandMark className="size-10" />
          <BrandName className="text-2xl text-white" />
        </div>
        <div className="relative mt-auto space-y-8">
          <div className="space-y-3">
            <h2 className="max-w-lg text-4xl font-extrabold leading-tight">
              Every government tender in India, <span className="text-saffron">one intelligent workspace.</span>
            </h2>
            <p className="max-w-md text-white/70">
              Search 36 states and union territories, prepare bids, evaluate fairly and let AI read the fine print for you.
            </p>
          </div>
          <TileMap />
          <ul className="grid max-w-lg gap-3 text-sm text-white/80 sm:grid-cols-3">
            <li className="flex items-center gap-2">
              <BarChart3 className="size-4 text-saffron" /> Live market insights
            </li>
            <li className="flex items-center gap-2">
              <Bot className="size-4 text-saffron" /> AI tender assistant
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-saffron" /> Role-based control
            </li>
          </ul>
        </div>
      </aside>
      <main className="relative flex flex-col bg-background">
        <div className="flex items-center justify-between p-6">
          <Link to="/login" className="flex items-center gap-2 lg:invisible">
            <BrandMark />
            <BrandName />
          </Link>
          <ThemeToggle />
        </div>
        <div className="flex flex-1 items-center justify-center px-6 pb-12">
          <div className="w-full max-w-md space-y-8">
            <div className="space-y-2">
              <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
              {subtitle && <p className="text-muted-foreground">{subtitle}</p>}
            </div>
            {children}
          </div>
        </div>
      </main>
    </div>
  )
}
