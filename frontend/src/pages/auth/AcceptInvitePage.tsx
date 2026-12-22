import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery } from "@tanstack/react-query"
import { Building2, Loader2, ShieldCheck } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { Link, useNavigate, useSearchParams } from "react-router"
import { z } from "zod"

import { TextField } from "@/components/forms/fields"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { LoginResponse } from "@/lib/types"

import { AuthLayout } from "./AuthLayout"
import { PasswordStrength, passwordOk } from "./PasswordStrength"

interface Invite {
  email: string
  full_name: string | null
  organization_name: string | null
  role_names: string[]
  expires_at: string
}

const schema = z
  .object({
    full_name: z.string().trim().min(2, "Enter your full name"),
    password: z.string().refine(passwordOk, "Password doesn't meet the rules"),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords don't match" })

export default function AcceptInvitePage() {
  const [params] = useSearchParams()
  const token = params.get("token") ?? ""
  const navigate = useNavigate()
  const { setSession } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => http.get<Invite>(`/invitations/${encodeURIComponent(token)}`),
    enabled: Boolean(token),
  })
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    values: { full_name: invite.data?.full_name ?? "", password: "", confirm: "" },
  })
  const password = useWatch({ control: form.control, name: "password" }) ?? ""

  if (!token || invite.isError) {
    return (
      <AuthLayout title="Invitation not valid" subtitle="It may have expired or already been used.">
        <Button asChild variant="outline" className="w-full">
          <Link to="/login">Back to sign in</Link>
        </Button>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="You're invited to TenderHub" subtitle="Set your name and password to activate your account.">
      {invite.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="space-y-2 rounded-xl border bg-card p-4">
          <p className="text-sm text-muted-foreground">{invite.data?.email}</p>
          <div className="flex flex-wrap items-center gap-2">
            {invite.data?.organization_name && (
              <Badge variant="secondary">
                <Building2 /> {invite.data.organization_name}
              </Badge>
            )}
            {invite.data?.role_names.map((r) => (
              <Badge key={r} className="bg-primary/10 text-primary">
                <ShieldCheck /> {r}
              </Badge>
            ))}
          </div>
        </div>
      )}
      <form
        noValidate
        className="space-y-6"
        onSubmit={form.handleSubmit(async (v) => {
          setError(null)
          try {
            const session = await http.post<LoginResponse>(`/invitations/${encodeURIComponent(token)}/accept`, {
              full_name: v.full_name,
              password: v.password,
            })
            setSession(session)
            navigate("/dashboard", { replace: true })
          } catch (e) {
            setError(e instanceof ApiError ? e.message : "Couldn't accept the invitation.")
          }
        })}
      >
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <FieldGroup>
          <TextField control={form.control} name="full_name" label="Full name" autoComplete="name" />
          <TextField control={form.control} name="password" label="Password" type="password" autoComplete="new-password" />
          <TextField control={form.control} name="confirm" label="Confirm password" type="password" autoComplete="new-password" />
        </FieldGroup>
        <PasswordStrength value={password} />
        <Button type="submit" className="h-11 w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Activate account
        </Button>
      </form>
    </AuthLayout>
  )
}
