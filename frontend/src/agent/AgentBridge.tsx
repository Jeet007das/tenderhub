// Mounted once inside the router (AppShell): gives the agent's executor the router's navigate and location, and,
// for users who may use the agent, exposes the page hook its browser executor (Playwright MCP) drives this tab with.
import { useEffect, useLayoutEffect } from "react"
import { useLocation, useNavigate } from "react-router"

import { useAuth } from "@/lib/auth"

import { installPageHook } from "./pageHook"
import { bindNavigator, publishLocation } from "./runtime"

export function AgentBridge() {
  const navigate = useNavigate()
  const location = useLocation()
  const { can, feature } = useAuth()
  const allowed = can("ai.ui_agent") && feature("ui_agent")
  useEffect(() => {
    bindNavigator((to) => void navigate(to))
    return () => bindNavigator(null)
  }, [navigate])
  useLayoutEffect(() => {
    publishLocation({ pathname: location.pathname, search: location.search })
  }, [location.pathname, location.search])
  useEffect(() => (allowed ? installPageHook() : undefined), [allowed])
  return null
}
