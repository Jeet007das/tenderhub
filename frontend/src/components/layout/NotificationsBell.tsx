import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Bell, CheckCheck } from "lucide-react"
import { Link, useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { fromNow } from "@/lib/format"
import { qk, useUnreadCount } from "@/lib/queries"
import type { AppNotification, Page } from "@/lib/types"
import { cn } from "@/lib/utils"

export function NotificationsBell() {
  const { can } = useAuth()
  const unread = useUnreadCount()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const list = useQuery({
    queryKey: ["notifications", "recent"],
    queryFn: () => http.get<Page<AppNotification>>("/notifications", { page_size: 8 }),
    enabled: can("notifications.view"),
  })
  const markAll = useMutation({
    mutationFn: () => http.post("/notifications/read-all"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] })
      void queryClient.invalidateQueries({ queryKey: qk.unread })
    },
  })
  if (!can("notifications.view")) return null
  const count = unread.data?.count ?? 0
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${count} unread`}>
          <Bell />
          {count > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-saffron px-1 text-[10px] font-bold text-saffron-foreground">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="font-semibold">Notifications</p>
          <Button variant="ghost" size="sm" onClick={() => markAll.mutate()} disabled={count === 0}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <ScrollArea className="max-h-96">
          {list.data?.items.length ? (
            <ul className="divide-y">
              {list.data.items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={cn("flex w-full gap-3 px-4 py-3 text-left hover:bg-muted/60", !n.read_at && "bg-primary/5")}
                    onClick={() => {
                      void http.post(`/notifications/${n.id}/read`).then(() => queryClient.invalidateQueries({ queryKey: qk.unread }))
                      if (n.link) navigate(n.link)
                    }}
                  >
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-primary")} />
                    <span className="min-w-0 space-y-0.5">
                      <span className="block truncate text-sm font-medium">{n.title}</span>
                      <span className="line-clamp-2 block text-xs text-muted-foreground">{n.body}</span>
                      <span className="block text-[11px] text-muted-foreground">{fromNow(n.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">You're all caught up.</p>
          )}
        </ScrollArea>
        <div className="border-t p-2">
          <Button asChild variant="ghost" className="w-full">
            <Link to="/notifications">View all notifications</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
