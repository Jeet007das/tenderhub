import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { CheckCircle2, Loader2 } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { Link, useSearchParams } from "react-router"
import { z } from "zod"

import { TextField } from "@/components/forms/fields"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { ApiError, http } from "@/lib/api"

import { AuthLayout } from "./AuthLayout"
import { PasswordStrength, passwordOk } from "./PasswordStrength"

const schema = z
  .object({ password: z.string().refine(passwordOk, "Password doesn't meet the rules"), confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords don't match" })

export default function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get("token") ?? ""
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { password: "", confirm: "" } })
  const password = useWatch({ control: form.control, name: "password" }) ?? ""

  return (
    <AuthLayout title="Choose a new password" subtitle="Signing in again will be required on all your devices.">
      {done ? (
        <div className="flex flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center">
          <CheckCircle2 className="size-12 text-success" />
          <p className="font-medium">Password updated.</p>
          <Button asChild className="w-full">
            <Link to="/login">Sign in</Link>
          </Button>
        </div>
      ) : (
        <form
          noValidate
          className="space-y-6"
          onSubmit={form.handleSubmit(async (v) => {
            setError(null)
            try {
              await http.post("/auth/reset-password", { token, password: v.password })
              setDone(true)
            } catch (e) {
              setError(e instanceof ApiError ? e.message : "Reset failed.")
            }
          })}
        >
          {(error || !token) && (
            <Alert variant="destructive">
              <AlertDescription>{error ?? "This link is missing its token."}</AlertDescription>
            </Alert>
          )}
          <FieldGroup>
            <TextField control={form.control} name="password" label="New password" type="password" autoComplete="new-password" />
            <TextField control={form.control} name="confirm" label="Confirm password" type="password" autoComplete="new-password" />
          </FieldGroup>
          <PasswordStrength value={password} />
          <Button type="submit" className="h-11 w-full" disabled={!token || form.formState.isSubmitting}>
            {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Update password
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
