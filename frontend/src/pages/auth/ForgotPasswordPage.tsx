import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2, MailCheck } from "lucide-react"
import { useForm } from "react-hook-form"
import { Link } from "react-router"
import { z } from "zod"

import { TextField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import { http } from "@/lib/api"

import { AuthLayout } from "./AuthLayout"

const schema = z.object({ email: z.email("Enter a valid email address") })

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false)
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { email: "" } })
  return (
    <AuthLayout title="Reset your password" subtitle="We'll email you a secure link to choose a new one.">
      {sent ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
          <MailCheck className="size-10 text-success" />
          <p className="text-sm text-muted-foreground">If an account exists for that email, a reset link is on its way. It expires in 1 hour.</p>
        </div>
      ) : (
        <form
          noValidate
          className="space-y-6"
          onSubmit={form.handleSubmit(async (v) => {
            await http.post("/auth/forgot-password", v).catch(() => undefined)
            setSent(true)
          })}
        >
          <TextField control={form.control} name="email" label="Email" type="email" autoComplete="email" />
          <Button type="submit" className="h-11 w-full" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting && <Loader2 className="animate-spin" />} Send reset link
          </Button>
        </form>
      )}
      <p className="text-center text-sm">
        <Link to="/login" className="font-medium text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  )
}
