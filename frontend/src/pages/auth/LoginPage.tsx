import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { ArrowRight, Loader2, UserRoundCog } from "lucide-react"
import { useForm } from "react-hook-form"
import { Link, Navigate, useNavigate, useSearchParams } from "react-router"
import { z } from "zod"

import { TextField } from "@/components/forms/fields"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { ApiError } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { takeSignOutReason } from "@/lib/idle"

import { AuthLayout } from "./AuthLayout"

const schema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
})
type Values = z.infer<typeof schema>

// Dev-only shortcut: the seeded demo accounts (reserved demo.example domain, never real mailboxes).
const DEMO = [
  ["admin@demo.example", "Administrator"],
  ["officer@demo.example", "Procurement officer"],
  ["evaluator@demo.example", "Evaluator"],
  ["bidder@demo.example", "Bidder (Sahyadri Infra)"],
  ["auditor@demo.example", "Auditor"],
  ["viewer@demo.example", "Viewer"],
] as const
const DEMO_PASSWORD = "Tender@2026!"

export default function LoginPage() {
  const { login, status } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  // Read once: why this tab was signed out (only "idle" today).
  const [signedOut] = useState(takeSignOutReason)
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } })
  const next = params.get("next")
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard"

  if (status === "authenticated") return <Navigate to={target} replace />

  async function onSubmit(values: Values) {
    setError(null)
    try {
      await login(values.email, values.password)
      navigate(target, { replace: true })
    } catch (e) {
      const err = e instanceof ApiError ? e : null
      if (err?.code === "email_not_verified") {
        setError("Verify your email first. We've sent you a link — check your inbox.")
      } else {
        setError(err?.message ?? "Couldn't sign in. Try again.")
      }
    }
  }

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to continue to your tender workspace.">
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!error && signedOut === "idle" && (
          <Alert>
            <AlertDescription>You were signed out after an hour without activity. Sign in again to continue.</AlertDescription>
          </Alert>
        )}
        <FieldGroup>
          <TextField control={form.control} name="email" label="Email" type="email" autoComplete="email" placeholder="you@company.com" />
          <TextField control={form.control} name="password" label="Password" type="password" autoComplete="current-password" />
        </FieldGroup>
        <div className="flex items-center justify-end">
          <Link to="/forgot-password" className="text-sm font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="lg" className="h-11 w-full text-base" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" /> : <ArrowRight />}
          Sign in
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        New to TenderHub?{" "}
        <Link to="/register" className="font-medium text-primary hover:underline">
          Create a vendor account
        </Link>
      </p>
      {import.meta.env.DEV && (
        <div className="rounded-xl border border-dashed bg-muted/40 p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <UserRoundCog className="size-4 text-primary" /> Demo accounts (development only)
          </p>
          <div className="grid grid-cols-2 gap-2">
            {DEMO.map(([email, role]) => (
              <Button
                key={email}
                type="button"
                variant="outline"
                size="sm"
                className="h-auto justify-start py-1.5 text-left"
                onClick={() => {
                  form.setValue("email", email)
                  form.setValue("password", DEMO_PASSWORD)
                }}
              >
                <span className="truncate text-xs">{role}</span>
              </Button>
            ))}
          </div>
        </div>
      )}
    </AuthLayout>
  )
}
