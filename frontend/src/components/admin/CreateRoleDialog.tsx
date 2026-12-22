import { useEffect } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Loader2, Plus } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { NumberField, SelectField, TextareaField, TextField } from "@/components/forms/fields"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { ApiError, http } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { PermissionGroup, Role } from "@/lib/types"

import { adminKeys } from "./hooks"

export const ROLE_KEY_PATTERN = /^[a-z][a-z0-9_]{2,40}$/

export function CreateRoleDialog({
  open,
  onOpenChange,
  roles,
  groups,
  maxLevel,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  roles: Role[]
  groups: PermissionGroup[]
  /** Exclusive ceiling: the new role must sit below the caller. */
  maxLevel: number
}) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const ceiling = Math.min(maxLevel - 1, 89)
  const schema = z.object({
    key: z
      .string()
      .trim()
      .regex(ROLE_KEY_PATTERN, "3–41 chars: lowercase letters, digits and underscores, starting with a letter")
      .refine((k) => !roles.some((r) => r.key === k), "A role with this key already exists"),
    name: z.string().trim().min(2, "Give the role a name"),
    description: z.string().trim().max(300).optional(),
    level: z.number({ error: "Enter a level" }).int().min(1).max(ceiling, `Must be below your level (max ${ceiling})`),
    template: z.string().optional(),
    permissions: z.array(z.string()),
  })
  type Values = z.infer<typeof schema>
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { key: "", name: "", description: "", level: Math.min(20, ceiling), template: "none", permissions: [] },
  })
  useEffect(() => {
    if (!open) form.reset()
  }, [open, form])
  const template = useWatch({ control: form.control, name: "template" })
  const perms = useWatch({ control: form.control, name: "permissions" })
  useEffect(() => {
    if (!template || template === "none") return
    const src = roles.find((r) => r.key === template)
    if (src) form.setValue("permissions", src.permissions.filter((p) => can(p)), { shouldDirty: true })
  }, [template, roles, form, can])
  const toggle = (code: string, on: boolean) =>
    form.setValue("permissions", on ? [...perms, code] : perms.filter((p) => p !== code), { shouldDirty: true })
  const create = useMutation({
    mutationFn: (v: Values) =>
      http.post<Role>("/admin/roles", {
        key: v.key,
        name: v.name,
        description: v.description ?? "",
        level: v.level,
        permissions: v.permissions,
      }),
    onSuccess: (r) => {
      toast.success(`Role “${r.name}” created`)
      void qc.invalidateQueries({ queryKey: adminKeys.roles })
      onOpenChange(false)
    },
    onError: (e) => {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fieldErrors())) form.setError(k as "key", { message: m })
      toast.error(e instanceof ApiError ? e.message : "Couldn't create the role")
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Create a custom role</DialogTitle>
          <DialogDescription>Combine permissions into a reusable role. You can only grant permissions you hold yourself.</DialogDescription>
        </DialogHeader>
        <form id="create-role" noValidate onSubmit={form.handleSubmit((v) => create.mutate(v))} className="grid gap-6 md:grid-cols-[1fr_1.2fr]">
          <FieldGroup>
            <TextField control={form.control} name="key" label="Key" required placeholder="e.g. regional_reviewer" description="Permanent identifier." />
            <TextField control={form.control} name="name" label="Name" required placeholder="Regional reviewer" />
            <TextareaField control={form.control} name="description" label="Description" rows={3} />
            <NumberField control={form.control} name="level" label="Level" required description={`1–${ceiling}. Higher levels can manage lower ones.`} />
            <SelectField
              control={form.control}
              name="template"
              label="Start from"
              options={[{ value: "none", label: "Blank" }, ...roles.filter((r) => r.key !== "super_admin").map((r) => ({ value: r.key, label: r.name }))]}
            />
          </FieldGroup>
          <div className="min-w-0">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">Permissions</p>
              <span className="text-xs text-muted-foreground">{perms.length} selected</span>
            </div>
            <ScrollArea className="h-[420px] rounded-lg border">
              <div className="space-y-4 p-3">
                {groups.map((g) => (
                  <div key={g.module}>
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.module}</p>
                    <div className="space-y-1">
                      {g.permissions.map((p) => {
                        const held = can(p.code)
                        return (
                          <label key={p.code} className="flex cursor-pointer items-start gap-2 rounded-md p-1.5 text-sm hover:bg-muted/60 has-disabled:cursor-not-allowed has-disabled:opacity-50">
                            <Checkbox className="mt-0.5" checked={perms.includes(p.code)} disabled={!held} onCheckedChange={(v) => toggle(p.code, v === true)} />
                            <span className="min-w-0">
                              <span className="block font-mono text-xs">{p.code}</span>
                              <span className="block text-xs text-muted-foreground">{p.description}</span>
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="create-role" disabled={create.isPending}>
            {create.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Create role
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
