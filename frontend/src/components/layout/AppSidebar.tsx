import { ChevronsUpDown, LogOut, Settings, UserRound } from "lucide-react"
import { Link, NavLink, useLocation, useNavigate } from "react-router"

import { Icon } from "@/components/common/Icon"
import { UserAvatar } from "@/components/common/UserAvatar"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarRail,
} from "@/components/ui/sidebar"
import { useAuth } from "@/lib/auth"
import { useNavigation } from "@/lib/queries"

import { BrandMark, BrandName } from "./Brand"

/** Menus come from the server (GET /api/me/navigation): admins decide what each role sees. */
export function AppSidebar() {
  const { data, isLoading } = useNavigation()
  const { pathname } = useLocation()
  const isActive = (path: string) => pathname === path || (path !== "/" && pathname.startsWith(`${path}/`))

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      <SidebarHeader className="px-3 py-4">
        <Link to="/dashboard" className="flex items-center gap-2.5 overflow-hidden">
          <BrandMark />
          <div className="flex flex-col leading-none group-data-[collapsible=icon]:hidden">
            <BrandName className="text-sidebar-accent-foreground" />
            <span className="text-[11px] text-sidebar-foreground/60">Tenders across India</span>
          </div>
        </Link>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        {isLoading && (
          <SidebarGroup>
            {Array.from({ length: 8 }, (_, i) => (
              <SidebarMenuSkeleton key={i} showIcon />
            ))}
          </SidebarGroup>
        )}
        {data?.groups.map((group) => (
          <SidebarGroup key={group.key}>
            <SidebarGroupLabel className="text-sidebar-foreground/50 uppercase tracking-wider text-[10.5px]">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.key}>
                    <SidebarMenuButton
                      asChild
                      isActive={isActive(item.path)}
                      tooltip={item.label}
                      className="data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground data-[active=true]:shadow-md data-[active=true]:shadow-sidebar-primary/30"
                    >
                      <NavLink to={item.path}>
                        <Icon name={item.icon} />
                        <span>{item.label}</span>
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

function SidebarUser() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  if (!user) return null
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              <UserAvatar name={user.full_name} documentId={user.avatar_document_id} className="size-8 rounded-lg" />
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold text-sidebar-accent-foreground">{user.full_name}</span>
                <span className="truncate text-xs text-sidebar-foreground/60">{user.roles.map((r) => r.name).join(", ")}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-64" side="right" align="end" sideOffset={8}>
            <DropdownMenuLabel className="font-normal">
              <div className="flex items-center gap-2">
                <UserAvatar name={user.full_name} documentId={user.avatar_document_id} className="size-9" />
                <div className="min-w-0">
                  <p className="truncate font-semibold">{user.full_name}</p>
                  <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                </div>
              </div>
              {user.organization && (
                <Badge variant="secondary" className="mt-2 max-w-full truncate">
                  {user.organization.name}
                </Badge>
              )}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate("/profile")}>
              <UserRound /> Profile
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate("/profile?tab=security")}>
              <Settings /> Security & sessions
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={async () => {
                await logout()
                navigate("/login")
              }}
            >
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
