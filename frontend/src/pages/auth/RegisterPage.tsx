import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery } from "@tanstack/react-query"
import { Loader2, MailCheck } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { Link } from "react-router"
import { z } from "zod"

import { ComboboxField, TextField } from "@/components/forms/fields"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { ApiError, http } from "@/lib/api"
import type { PublicConfig } from "@/lib/types"

import { AuthLayout } from "./AuthLayout"
import { PasswordStrength, passwordOk } from "./PasswordStrength"

const STATES = [
  "AN:Andaman and Nicobar Islands", "AP:Andhra Pradesh", "AR:Arunachal Pradesh", "AS:Assam", "BR:Bihar", "CH:Chandigarh",
  "CG:Chhattisgarh", "DH:Dadra and Nagar Haveli and Daman and Diu", "DL:Delhi", "GA:Goa", "GJ:Gujarat", "HR:Haryana",
  "HP:Himachal Pradesh", "JK:Jammu and Kashmir", "JH:Jharkhand", "KA:Karnataka", "KL:Kerala", "LA:Ladakh", "LD:Lakshadweep",
  "MP:Madhya Pradesh", "MH:Maharashtra", "MN:Manipur", "ML:Meghalaya", "MZ:Mizoram", "NL:Nagaland", "OD:Odisha",
  "PY:Puducherry", "PB:Punjab", "RJ:Rajasthan", "SK:Sikkim", "TN:Tamil Nadu", "TG:Telangana", "TR:Tripura",
  "UP:Uttar Pradesh", "UK:Uttarakhand", "WB:West Bengal",
].map((s) => ({ value: s.split(":")[0], label: s.split(":")[1] }))

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

const schema = z
  .object({
    full_name: z.string().trim().min(2, "Enter your full name"),
    email: z.email("Enter a valid work email"),
    organization_name: z.string().trim().min(2, "Enter your company name"),
    state_code: z.string().nullable().optional(),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .optional()
      .refine((v) => !v || GSTIN.test(v), "GSTIN looks invalid (15 characters, e.g. 27ABCDE1234F1Z5)"),
    phone: z.string().trim().optional(),
    password: z.string().refine(passwordOk, "Password doesn't meet the rules below"),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords don't match" })
type Values = z.infer<typeof schema>

export default function RegisterPage() {
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const config = useQuery({ queryKey: ["public-config"], queryFn: () => http.get<PublicConfig>("/public/config") })
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: "", email: "", organization_name: "", state_code: null, gstin: "", phone: "", password: "", confirm: "" },
  })
  const password = useWatch({ control: form.control, name: "password" }) ?? ""

  async function onSubmit(values: Values) {
    setError(null)
    try {
      const { confirm: _confirm, ...body } = values
      void _confirm
      await http.post("/auth/register", { ...body, gstin: body.gstin || null, phone: body.phone || null })
      setDone(values.email)
    } catch (e) {
      if (e instanceof ApiError) {
        const fields = e.fieldErrors()
        for (const [k, msg] of Object.entries(fields)) form.setError(k as keyof Values, { message: msg })
        setError(e.message)
      } else setError("Couldn't create your account. Try again.")
    }
  }

  if (done) {
    return (
      <AuthLayout title="Check your inbox" subtitle={<>We sent a verification link to <strong>{done}</strong>.</>}>
        <div className="flex flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center">
          <div className="grid size-14 place-items-center rounded-full bg-success/15 text-success">
            <MailCheck className="size-7" />
          </div>
          <p className="text-sm text-muted-foreground">Open the link to activate your account, then sign in.</p>
          <Button asChild className="w-full">
            <Link to="/login">Go to sign in</Link>
          </Button>
        </div>
      </AuthLayout>
    )
  }

  if (config.data && !config.data.self_registration) {
    return (
      <AuthLayout title="Sign-up is invite-only" subtitle="Ask your administrator for an invitation.">
        <Button asChild variant="outline" className="w-full">
          <Link to="/login">Back to sign in</Link>
        </Button>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Create your vendor account" subtitle="Find tenders across India and bid online in minutes.">
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <TextField control={form.control} name="full_name" label="Full name" autoComplete="name" required className="sm:col-span-2" />
          <TextField control={form.control} name="email" label="Work email" type="email" autoComplete="email" required className="sm:col-span-2" />
          <TextField control={form.control} name="organization_name" label="Company name" autoComplete="organization" required className="sm:col-span-2" />
          <ComboboxField control={form.control} name="state_code" label="Home state" options={STATES} placeholder="Select state" />
          <TextField control={form.control} name="phone" label="Mobile" type="tel" autoComplete="tel" placeholder="+91" />
          <TextField control={form.control} name="gstin" label="GSTIN (optional)" placeholder="27ABCDE1234F1Z5" className="sm:col-span-2" />
          <TextField control={form.control} name="password" label="Password" type="password" autoComplete="new-password" required />
          <TextField control={form.control} name="confirm" label="Confirm password" type="password" autoComplete="new-password" required />
        </FieldGroup>
        <PasswordStrength value={password} />
        <Button type="submit" size="lg" className="h-11 w-full text-base" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Loader2 className="animate-spin" />}
          Create account
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        Already registered?{" "}
        <Link to="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  )
}
