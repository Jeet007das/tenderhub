import { useEffect, useRef, useState } from "react"
import { CheckCircle2, Loader2, XCircle } from "lucide-react"
import { Link, useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { ApiError, http } from "@/lib/api"

import { AuthLayout } from "./AuthLayout"

export default function VerifyEmailPage() {
  const [params] = useSearchParams()
  const token = params.get("token")
  const [state, setState] = useState<"working" | "ok" | "error">(token ? "working" : "error")
  const [message, setMessage] = useState(token ? "" : "This link is missing its token.")
  const sent = useRef(false)

  useEffect(() => {
    if (!token || sent.current) return
    sent.current = true
    http
      .post<{ message: string }>("/auth/verify-email", { token })
      .then((r) => {
        setState("ok")
        setMessage(r.message)
      })
      .catch((e) => {
        setState("error")
        setMessage(e instanceof ApiError ? e.message : "Verification failed.")
      })
  }, [token])

  return (
    <AuthLayout title="Email verification">
      <div className="flex flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center">
        {state === "working" && <Loader2 className="size-10 animate-spin text-primary" />}
        {state === "ok" && <CheckCircle2 className="size-12 text-success" />}
        {state === "error" && <XCircle className="size-12 text-destructive" />}
        <p className="font-medium">
          {state === "working" ? "Verifying your email…" : state === "ok" ? "Your email is verified." : "We couldn't verify this link."}
        </p>
        {message && <p className="text-sm text-muted-foreground">{message}</p>}
        <Button asChild className="w-full">
          <Link to="/login">Continue to sign in</Link>
        </Button>
      </div>
    </AuthLayout>
  )
}
