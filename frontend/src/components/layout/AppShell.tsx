import { Fragment, Suspense } from "react"
import { Link, Navigate, Outlet, useLocation, useMatches } from "react-router"

import { AgentBridge } from "@/agent/AgentBridge"
import { QuickAssistant } from "@/components/ai/QuickAssistant"
import { AgentBanner } from "@/components/agent/AgentBanner"
import { LoadingGrid } from "@/components/common/States"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { useAuth } from "@/lib/auth"

import { AppSidebar } from "./AppSidebar"
import { CommandPalette } from "./CommandPalette"
import { NotificationsBell } from "./NotificationsBell"
import { ThemeToggle } from "./ThemeToggle"
import { FullScreenLoader } from "./FullScreenLoader"
import { IdleSignOut } from "./IdleSignOut"

export interface RouteHandle {
  crumb?: string
}

/** Authenticated layout: server-driven sidebar, header with ⌘K search, bell, theme toggle. */
export function AppShell() {
  const { status, user } = useAuth()
  const location = useLocation()
  if (status === "loading") return <FullScreenLoader />
  if (status === "anonymous" || !user) {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/login?next=${next}`} replace />
  }
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur-md">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="h-5" />
          <Crumbs />
          <div className="ml-auto flex flex-1 items-center justify-end gap-1.5">
            <div className="hidden flex-1 justify-end md:flex">
              <CommandPalette />
            </div>
            <NotificationsBell />
            <ThemeToggle />
          </div>
        </header>
        <AgentBanner />
        <div className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 md:px-8">
          <Suspense fallback={<LoadingGrid rows={4} />}>
            <Outlet />
          </Suspense>
        </div>
        <QuickAssistant />
        <AgentBridge />
        <IdleSignOut />
      </SidebarInset>
    </SidebarProvider>
  )
}

function Crumbs() {
  const matches = useMatches()
  const crumbs = matches
    .map((m) => ({ path: m.pathname, crumb: (m.handle as RouteHandle | undefined)?.crumb }))
    .filter((m): m is { path: string; crumb: string } => Boolean(m.crumb))
  if (!crumbs.length) return null
  return (
    <Breadcrumb className="hidden sm:block">
      <BreadcrumbList>
        {crumbs.map((c, i) => (
          <Fragment key={c.path}>
            {i > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem>
              {i === crumbs.length - 1 ? (
                <BreadcrumbPage>{c.crumb}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link to={c.path}>{c.crumb}</Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
