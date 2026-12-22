import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { BellRing, BookmarkPlus } from "lucide-react"
import { useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { Link, useNavigate } from "react-router"
import { toast } from "sonner"
import { z } from "zod"

import { SelectField, SwitchField, TextField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { ApiError, http } from "@/lib/api"
import type { SavedSearch } from "@/lib/types"

const schema = z.object({
  name: z.string().trim().min(2, "Give the search a name").max(80, "Keep it under 80 characters"),
  alert_enabled: z.boolean(),
  alert_frequency: z.enum(["instant", "daily"]),
})
type Values = z.infer<typeof schema>

/** "Save search" dialog → POST /saved-searches with the current filters. */
export function SaveSearchDialog({
  filters,
  suggestedName,
  disabled,
}: {
  filters: Record<string, unknown>
  suggestedName: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: { name: suggestedName, alert_enabled: true, alert_frequency: "daily" },
  })
  const alertOn = useWatch({ control: form.control, name: "alert_enabled" })
  const mutation = useMutation({
    mutationFn: (v: Values) => http.post<SavedSearch>("/saved-searches", { ...v, filters }),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["saved-searches"] })
      setOpen(false)
      toast.success(`Saved "${saved?.name ?? form.getValues("name")}"`, {
        description: form.getValues("alert_enabled") ? "We'll alert you when new tenders match." : undefined,
        action: { label: "View", onClick: () => navigate("/saved-searches") },
      })
    },
    onError: (e) => {
      if (e instanceof ApiError) {
        const fields = e.fieldErrors()
        if (fields.name) form.setError("name", { message: fields.name })
        else toast.error(e.message)
      } else toast.error("Couldn't save this search")
    },
  })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <BookmarkPlus /> Save search
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save this search</DialogTitle>
          <DialogDescription>
            Run it again in one click from <Link to="/saved-searches" className="text-primary underline-offset-2 hover:underline">Saved searches</Link>, and
            optionally get alerts for new matches.
          </DialogDescription>
        </DialogHeader>
        <form id="save-search" onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
          <TextField control={form.control} name="name" label="Name" required placeholder="e.g. Solar projects in Gujarat" />
          <SwitchField
            control={form.control}
            name="alert_enabled"
            label="Alert me about new matches"
            description="In-app notifications, plus email if you have it turned on."
          />
          {alertOn && (
            <SelectField
              control={form.control}
              name="alert_frequency"
              label="Frequency"
              options={[
                { value: "instant", label: "Instantly" },
                { value: "daily", label: "Daily digest" },
              ]}
            />
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" form="save-search" disabled={mutation.isPending}>
            <BellRing /> {mutation.isPending ? "Saving…" : "Save search"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
