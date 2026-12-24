import { Compass } from "lucide-react"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"

export default function NotFoundPage() {
  return (
    <div data-agent-problem="not_found" className="mx-auto flex max-w-md flex-col items-center gap-4 py-24 text-center">
      <div className="grid size-16 place-items-center rounded-2xl bg-primary/10 text-primary">
        <Compass className="size-8" />
      </div>
      <h1 className="text-3xl font-bold">Page not found</h1>
      <p className="text-muted-foreground">The page you're looking for doesn't exist or has moved.</p>
      <Button asChild>
        <Link to="/dashboard">Back to dashboard</Link>
      </Button>
    </div>
  )
}
