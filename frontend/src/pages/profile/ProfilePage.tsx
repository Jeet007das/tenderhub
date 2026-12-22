// Account settings in three tabs (?tab=profile|security|organization): personal details and
// photo, password and sessions, and the organisation's procurement profile.
import { useEffect, useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Building2, Camera, KeyRound, Laptop, LogOut, Mail, MonitorSmartphone, Shield, Smartphone, Trash2, UserRound } from "lucide-react"
import { useForm, useWatch, type FieldPath, type FieldValues, type UseFormSetError } from "react-hook-form"
import { useSearchParams } from "react-router"
import { toast } from "sonner"
import { z } from "zod"

import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { FileDropzone } from "@/components/common/FileDropzone"
import { PageHeader } from "@/components/common/PageHeader"
import { EmptyState, ErrorState, LoadingGrid } from "@/components/common/States"
import { UserAvatar } from "@/components/common/UserAvatar"
import { MultiComboboxField, NumberField, SwitchField, TextareaField, TextField } from "@/components/forms/fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDateTime, fromNow, titleCase } from "@/lib/format"
import { qk, useDomains, useStates } from "@/lib/queries"
import type { DocumentOut, Me, Organization, Session } from "@/lib/types"
import { PasswordStrength, passwordOk } from "@/pages/auth/PasswordStrength"

const TABS = ["profile", "security", "organization"] as const
type Tab = (typeof TABS)[number]

/** Map a 422's field messages onto the form (only fields the form has). */
function applyFieldErrors<T extends FieldValues>(e: unknown, setError: UseFormSetError<T>, fields: readonly string[]) {
  if (!(e instanceof ApiError)) return
  for (const [k, message] of Object.entries(e.fieldErrors())) if (fields.includes(k)) setError(k as FieldPath<T>, { message })
}

export default function ProfilePage() {
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  const tab: Tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "profile"
  if (!user) return null
  return (
    <>
      <PageHeader eyebrow="Account" title="Your profile" description="Manage how you appear, how you sign in, and your organisation's details." />
      <Tabs
        value={tab}
        onValueChange={(v) =>
          setParams((p) => {
            const n = new URLSearchParams(p)
            n.set("tab", v)
            return n
          })
        }
      >
        <TabsList className="mb-6">
          <TabsTrigger value="profile">
            <UserRound /> Profile
          </TabsTrigger>
          <TabsTrigger value="security">
            <Shield /> Security
          </TabsTrigger>
          {user.organization && (
            <TabsTrigger value="organization">
              <Building2 /> Organisation
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="profile">
          <ProfileTab user={user} />
        </TabsContent>
        <TabsContent value="security">
          <SecurityTab />
        </TabsContent>
        {user.organization && (
          <TabsContent value="organization">
            <OrganizationTab />
          </TabsContent>
        )}
      </Tabs>
    </>
  )
}

// ---------------------------------------------------------------- profile

const profileSchema = z.object({
  full_name: z.string().trim().min(2, "Enter your full name").max(120),
  phone: z
    .string()
    .trim()
    .regex(/^(\+?\d[\d\s-]{7,16})?$/, "Enter a valid phone number"),
  designation: z.string().trim().max(120),
})

function ProfileTab({ user }: { user: Me }) {
  const { reloadUser } = useAuth()
  const qc = useQueryClient()
  const [avatarBusy, setAvatarBusy] = useState(false)
  const form = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: { full_name: user.full_name, phone: user.phone ?? "", designation: user.designation ?? "" },
  })

  const setAvatar = async (documentId: string | null) => {
    setAvatarBusy(true)
    try {
      await http.patch<Me>("/me", { avatar_document_id: documentId })
      await reloadUser()
      if (documentId) void qc.invalidateQueries({ queryKey: qk.documentUrl(documentId) })
      toast.success(documentId ? "Photo updated" : "Photo removed")
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't update your photo")
    } finally {
      setAvatarBusy(false)
    }
  }

  const save = form.handleSubmit(async (v) => {
    try {
      await http.patch<Me>("/me", { full_name: v.full_name.trim(), phone: v.phone.trim() || null, designation: v.designation.trim() || null })
      await reloadUser()
      form.reset(v)
      toast.success("Profile saved")
    } catch (e) {
      applyFieldErrors(e, form.setError, ["full_name", "phone", "designation"])
      toast.error(e instanceof ApiError ? e.message : "Couldn't save your profile")
    }
  })

  return (
    <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
      <Card className="self-start overflow-hidden">
        <div className="h-20 bg-hero" />
        <CardContent className="-mt-12 space-y-4">
          <div className="flex flex-col items-center text-center">
            <div className="relative">
              <UserAvatar name={user.full_name} documentId={user.avatar_document_id} className="size-24 border-4 border-card text-2xl shadow-lg" />
              {avatarBusy && (
                <div className="absolute inset-0 grid place-items-center rounded-full bg-background/60">
                  <Spinner />
                </div>
              )}
            </div>
            <p className="mt-3 text-lg font-semibold">{user.full_name}</p>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Mail className="size-3.5" /> {user.email}
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              {user.is_super_admin && <Badge>Super admin</Badge>}
              {user.roles.map((r) => (
                <Badge key={r.key} variant="secondary">
                  {r.name}
                </Badge>
              ))}
            </div>
          </div>
          <FileDropzone
            kind="avatar"
            accept=".png,.jpg,.jpeg,.webp"
            maxSizeMb={2}
            multiple={false}
            label="Upload a new photo"
            hint="PNG, JPEG or WebP · up to 2 MB · square works best"
            onUploaded={(doc: DocumentOut) => void setAvatar(doc.id)}
          />
          {user.avatar_document_id && (
            <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={() => void setAvatar(null)} disabled={avatarBusy}>
              <Camera /> Remove photo
            </Button>
          )}
        </CardContent>
      </Card>

      <Card className="self-start">
        <form onSubmit={save} noValidate>
          <CardHeader>
            <CardTitle>Personal details</CardTitle>
            <CardDescription>Shown to colleagues and on documents you issue.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <TextField control={form.control} name="full_name" label="Full name" required autoComplete="name" className="md:col-span-2" />
            <TextField control={form.control} name="designation" label="Designation" placeholder="Executive Engineer" autoComplete="organization-title" />
            <TextField control={form.control} name="phone" label="Phone" type="tel" autoComplete="tel" placeholder="+91 98765 43210" />
            <div className="space-y-1 rounded-xl border bg-muted/30 p-3 text-sm md:col-span-2">
              <p className="text-muted-foreground">
                Email <span className="font-medium text-foreground">{user.email}</span>
                {user.email_verified ? <Badge variant="outline" className="ml-2">Verified</Badge> : <Badge variant="destructive" className="ml-2">Unverified</Badge>}
              </p>
              <p className="text-muted-foreground">
                Organisation <span className="font-medium text-foreground">{user.organization?.name ?? "—"}</span>
                {user.organization && ` · ${titleCase(user.organization.type)}`}
              </p>
              <p className="text-muted-foreground">
                Member since {formatDateTime(user.created_at)} · last sign-in {user.last_login_at ? fromNow(user.last_login_at) : "—"}
              </p>
            </div>
          </CardContent>
          <CardFooter className="justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => form.reset()} disabled={!form.formState.isDirty}>
              Discard
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting || !form.formState.isDirty}>
              {form.formState.isSubmitting && <Spinner />} Save changes
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- security

const passwordSchema = z
  .object({
    current_password: z.string().min(1, "Enter your current password"),
    new_password: z.string().refine(passwordOk, "Use 10+ characters with upper and lower case, a number and a symbol"),
    confirm: z.string(),
  })
  .refine((v) => v.new_password === v.confirm, { path: ["confirm"], message: "Passwords don't match" })
  .refine((v) => v.new_password !== v.current_password, { path: ["new_password"], message: "Choose a different password" })

function deviceOf(ua: string): { label: string; icon: typeof Laptop } {
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : /curl|python|httpx/i.test(ua) ? "API client" : "Browser"
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : ""
  const mobile = /Android|iPhone|iPad|Mobile/.test(ua)
  return { label: os ? `${browser} on ${os}` : browser, icon: mobile ? Smartphone : Laptop }
}

function SecurityTab() {
  const qc = useQueryClient()
  const form = useForm<z.infer<typeof passwordSchema>>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { current_password: "", new_password: "", confirm: "" },
  })
  const next = useWatch({ control: form.control, name: "new_password" })
  const sessions = useQuery({ queryKey: ["me", "sessions"], queryFn: () => http.get<Session[]>("/me/sessions") })
  const others = (sessions.data ?? []).filter((s) => !s.current)

  const change = form.handleSubmit(async (v) => {
    try {
      await http.post("/me/change-password", { current_password: v.current_password, new_password: v.new_password })
      form.reset()
      toast.success("Password changed", { description: "Other sessions may need to sign in again." })
      void qc.invalidateQueries({ queryKey: ["me", "sessions"] })
    } catch (e) {
      if (e instanceof ApiError && (e.status === 400 || e.status === 401 || e.code === "invalid_password")) {
        form.setError("current_password", { message: "That isn't your current password" })
      } else applyFieldErrors(e, form.setError, ["current_password", "new_password"])
      toast.error(e instanceof ApiError ? e.message : "Couldn't change the password")
    }
  })

  const revoke = async (id: string) => {
    try {
      await http.del(`/me/sessions/${id}`)
      qc.setQueryData<Session[]>(["me", "sessions"], (prev) => prev?.filter((s) => s.id !== id))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't sign out that session")
      throw e
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="self-start">
        <form onSubmit={change} noValidate>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-5 text-primary" /> Change password
            </CardTitle>
            <CardDescription>Use a password you don't use anywhere else.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <TextField control={form.control} name="current_password" label="Current password" type="password" autoComplete="current-password" required />
            <TextField control={form.control} name="new_password" label="New password" type="password" autoComplete="new-password" required />
            {next && <PasswordStrength value={next} />}
            <TextField control={form.control} name="confirm" label="Confirm new password" type="password" autoComplete="new-password" required />
          </CardContent>
          <CardFooter className="justify-end border-t pt-4">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />} Update password
            </Button>
          </CardFooter>
        </form>
      </Card>

      <Card className="self-start">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorSmartphone className="size-5 text-primary" /> Where you're signed in
          </CardTitle>
          <CardDescription>Sign out sessions you don't recognise, then change your password.</CardDescription>
        </CardHeader>
        <CardContent>
          {sessions.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          ) : sessions.error ? (
            <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
          ) : (
            <ul className="divide-y rounded-xl border">
              {(sessions.data ?? []).map((s) => {
                const d = deviceOf(s.user_agent ?? "")
                return (
                  <li key={s.id} className="flex items-center gap-3 p-3">
                    <div className="grid size-9 place-items-center rounded-lg bg-muted text-muted-foreground">
                      <d.icon className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        {d.label} {s.current && <Badge>This device</Badge>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {s.ip} · {s.last_used_at ? `active ${fromNow(s.last_used_at)}` : `signed in ${fromNow(s.created_at)}`}
                      </p>
                    </div>
                    {!s.current && (
                      <ConfirmDialog
                        title="Sign out this session?"
                        description={`${d.label} from ${s.ip} will need to sign in again.`}
                        confirmLabel="Sign out"
                        destructive
                        onConfirm={async () => {
                          await revoke(s.id)
                          toast.success("Session signed out")
                        }}
                        trigger={
                          <Button variant="ghost" size="icon-sm" aria-label={`Sign out ${d.label}`}>
                            <Trash2 />
                          </Button>
                        }
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
        {others.length > 1 && (
          <CardFooter className="border-t pt-4">
            <ConfirmDialog
              title={`Sign out ${others.length} other sessions?`}
              description="Every device except this one will need to sign in again."
              confirmLabel="Sign out all"
              destructive
              onConfirm={async () => {
                await Promise.allSettled(others.map((s) => revoke(s.id)))
                toast.success("Signed out of other sessions")
              }}
              trigger={
                <Button variant="outline" className="w-full">
                  <LogOut /> Sign out all other sessions
                </Button>
              }
            />
          </CardFooter>
        )}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- organisation

const orgSchema = z.object({
  name: z.string().trim().min(2, "Enter the organisation name").max(200),
  city: z.string().trim().max(100),
  address: z.string().trim().max(500),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, "GSTIN has 15 characters, e.g. 27AAACT1234A1Z5"),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]{5}\d{4}[A-Z])?$/, "PAN looks like AAACT1234A"),
  udyam_number: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(UDYAM-[A-Z]{2}-\d{2}-\d{7})?$/, "Format: UDYAM-MH-33-0001234"),
  domains: z.array(z.string()),
  states_served: z.array(z.string()),
  turnover_cr: z.number({ error: "Enter a number" }).min(0).nullable(),
  msme: z.boolean(),
  startup: z.boolean(),
})
type OrgValues = z.input<typeof orgSchema>

const toOrgValues = (o: Organization): OrgValues => ({
  name: o.name,
  city: o.city ?? "",
  address: o.address ?? "",
  gstin: o.gstin ?? "",
  pan: o.pan ?? "",
  udyam_number: o.udyam_number ?? "",
  domains: o.domains ?? [],
  states_served: o.states_served ?? [],
  turnover_cr: o.turnover_cr,
  msme: o.msme,
  startup: o.startup,
})

function OrganizationTab() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const editable = can(["bid.submit", "tender.create"], { any: true })
  const org = useQuery({ queryKey: ["me", "organization"], queryFn: () => http.get<Organization>("/me/organization") })
  const states = useStates().data ?? []
  const domains = useDomains().data ?? []
  const form = useForm<OrgValues, unknown, z.output<typeof orgSchema>>({
    resolver: zodResolver(orgSchema),
    defaultValues: { name: "", city: "", address: "", gstin: "", pan: "", udyam_number: "", domains: [], states_served: [], turnover_cr: null, msme: false, startup: false },
  })
  useEffect(() => {
    if (org.data) form.reset(toOrgValues(org.data))
  }, [org.data, form])
  const msme = useWatch({ control: form.control, name: "msme" })

  const save = form.handleSubmit(async (v) => {
    const blank = (s: string) => (s ? s : null)
    try {
      const next = await http.patch<Organization>("/me/organization", {
        ...v,
        city: blank(v.city),
        address: blank(v.address),
        gstin: blank(v.gstin),
        pan: blank(v.pan),
        udyam_number: blank(v.udyam_number),
      })
      qc.setQueryData(["me", "organization"], next)
      form.reset(toOrgValues(next))
      toast.success("Organisation saved", { description: "Recommendations now use the updated profile." })
    } catch (e) {
      applyFieldErrors(e, form.setError, Object.keys(orgSchema.shape))
      toast.error(e instanceof ApiError ? e.message : "Couldn't save the organisation")
    }
  })

  if (org.isLoading) return <LoadingGrid rows={2} />
  if (org.error) return <ErrorState error={org.error} onRetry={() => void org.refetch()} />
  if (!org.data) return <EmptyState title="No organisation" />

  return (
    <form onSubmit={save} noValidate>
      <fieldset disabled={!editable} className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Registration</CardTitle>
            <CardDescription>
              {titleCase(org.data.type)} organisation · {org.data.member_count} {org.data.member_count === 1 ? "member" : "members"}
              {!editable && " · read-only for your role"}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <TextField control={form.control} name="name" label="Legal name" required className="md:col-span-2" />
            <TextField control={form.control} name="gstin" label="GSTIN" placeholder="27AAACT1234A1Z5" />
            <TextField control={form.control} name="pan" label="PAN" placeholder="AAACT1234A" />
            <TextField control={form.control} name="city" label="City" />
            <NumberField control={form.control} name="turnover_cr" label="Average annual turnover" suffix="₹ Cr" min={0} step="0.01" />
            <TextareaField control={form.control} name="address" label="Registered address" rows={2} className="md:col-span-2" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Procurement profile</CardTitle>
            <CardDescription>Used for tender recommendations, MSE preference and exemptions.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <MultiComboboxField
              control={form.control}
              name="domains"
              label="Domains you work in"
              options={domains.map((d) => ({ value: d.key, label: d.name }))}
              placeholder="Choose domains"
            />
            <MultiComboboxField
              control={form.control}
              name="states_served"
              label="States you serve"
              options={states.map((s) => ({ value: s.code, label: s.name }))}
              placeholder="Choose states"
            />
            <div className="grid gap-3 md:grid-cols-2">
              <SwitchField control={form.control} name="msme" label="Registered MSE" description="Micro or small enterprise on Udyam." />
              <SwitchField control={form.control} name="startup" label="DPIIT startup" description="Recognised by DPIIT." />
            </div>
            {msme && <TextField control={form.control} name="udyam_number" label="Udyam registration number" placeholder="UDYAM-MH-33-0001234" />}
          </CardContent>
        </Card>
        {editable && (
          <div className="flex justify-end gap-2 lg:col-span-2">
            <Button type="button" variant="ghost" onClick={() => form.reset(toOrgValues(org.data))} disabled={!form.formState.isDirty}>
              Discard
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting || !form.formState.isDirty}>
              {form.formState.isSubmitting && <Spinner />} Save organisation
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  )
}
