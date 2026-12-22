// Bill of quantities editor: an editable table over useFieldArray("boq") with live line amounts,
// GST and grand total, row reordering, and paste-from-spreadsheet (TSV) import.
import { useId, useMemo, useState } from "react"
import { ArrowDown, ArrowUp, ClipboardPaste, Copy, Plus, Sheet as SheetIcon, Trash2 } from "lucide-react"
import { Controller, useFieldArray, useFormState, useWatch, type Control } from "react-hook-form"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatINR, formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

import { boqTotals, lineAmount, parseTsv, UNITS, type BoqRow, type TenderFormValues } from "./schema"

const inr2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 })

type NumKey = "quantity" | "estimated_rate" | "gst_pct"
type TextKey = "item_code" | "description" | "unit"

function TextCell({
  control,
  index,
  field,
  label,
  className,
  list,
  disabled,
}: {
  control: Control<TenderFormValues>
  index: number
  field: TextKey
  label: string
  className?: string
  list?: string
  disabled?: boolean
}) {
  return (
    <Controller
      control={control}
      name={`boq.${index}.${field}`}
      render={({ field: f, fieldState }) => (
        <Input
          {...f}
          value={f.value ?? ""}
          name={`boq.${index}.${field}`}
          aria-label={`Line ${index + 1} ${label}`}
          aria-invalid={fieldState.invalid}
          title={fieldState.error?.message}
          list={list}
          disabled={disabled}
          className={cn("h-8 min-w-0 px-2 text-sm", className)}
        />
      )}
    />
  )
}

function NumCell({
  control,
  index,
  field,
  label,
  disabled,
}: {
  control: Control<TenderFormValues>
  index: number
  field: NumKey
  label: string
  disabled?: boolean
}) {
  return (
    <Controller
      control={control}
      name={`boq.${index}.${field}`}
      render={({ field: f, fieldState }) => (
        <Input
          ref={f.ref}
          name={`boq.${index}.${field}`}
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          value={f.value ?? ""}
          onBlur={f.onBlur}
          onChange={(e) => f.onChange(e.target.value === "" ? null : Number(e.target.value))}
          aria-label={`Line ${index + 1} ${label}`}
          aria-invalid={fieldState.invalid}
          title={fieldState.error?.message}
          disabled={disabled}
          className="h-8 min-w-0 px-2 text-right text-sm tabular"
        />
      )}
    />
  )
}

const blankRow = (line: number): BoqRow => ({
  line_no: line,
  item_code: "",
  description: "",
  unit: "Nos",
  quantity: null,
  estimated_rate: null,
  gst_pct: 18,
})

export function BoqEditor({
  control,
  estimatedValue,
  disabled,
}: {
  control: Control<TenderFormValues>
  estimatedValue?: number | null
  disabled?: boolean
}) {
  const { fields, append, remove, move, insert, replace } = useFieldArray({ control, name: "boq" })
  const rows = useWatch({ control, name: "boq" }) ?? []
  const totals = boqTotals(rows)
  const unitListId = useId()
  const { errors: formErrors } = useFormState({ control, name: "boq" })
  const errors = formErrors.boq

  const importRows = (text: string, mode: "append" | "replace") => {
    const parsed = parseTsv(text, mode === "append" ? fields.length + 1 : 1)
    if (!parsed.length) {
      toast.error("No rows found. Copy whole rows: [code] · description · unit · quantity · rate · [GST %]")
      return 0
    }
    if (mode === "replace") replace(parsed)
    else append(parsed)
    toast.success(`Imported ${parsed.length} BOQ ${parsed.length === 1 ? "line" : "lines"}`)
    return parsed.length
  }

  const ratio = estimatedValue ? (totals.subtotal / estimatedValue) * 100 : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground">
          {fields.length ? `${fields.length} ${fields.length === 1 ? "line" : "lines"}` : "No lines yet"}
          <span className="hidden sm:inline"> · Paste rows from Excel straight into the table.</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <PasteDialog onImport={importRows} disabled={disabled} />
          <Button type="button" size="sm" onClick={() => append(blankRow(fields.length + 1))} disabled={disabled}>
            <Plus /> Add line
          </Button>
        </div>
      </div>

      <div
        className="overflow-x-auto rounded-xl border bg-card"
        onPaste={(e) => {
          if (disabled) return
          const text = e.clipboardData.getData("text/plain")
          if (text.includes("\t") && text.trim().split(/\r?\n/).length >= 1 && text.split("\t").length >= 4) {
            e.preventDefault()
            importRows(text, "append")
          }
        }}
      >
        <datalist id={unitListId}>
          {UNITS.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <Table className="min-w-[900px]">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="w-10 text-center">#</TableHead>
              <TableHead className="w-28">Item code</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="w-24">Unit</TableHead>
              <TableHead className="w-28 text-right">Quantity</TableHead>
              <TableHead className="w-32 text-right">Rate (₹)</TableHead>
              <TableHead className="w-20 text-right">GST %</TableHead>
              <TableHead className="w-36 text-right">Amount</TableHead>
              <TableHead className="w-28" aria-label="Row actions" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {fields.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={9} className="py-12 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                    <div className="grid size-10 place-items-center rounded-full bg-primary/10 text-primary">
                      <SheetIcon className="size-5" />
                    </div>
                    <p className="font-medium">Build the bill of quantities</p>
                    <p className="text-sm text-muted-foreground">
                      Add lines one by one, or copy rows from a spreadsheet and paste them here.
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            )}
            {fields.map((f, i) => {
              const row = rows[i]
              return (
                <TableRow key={f.id} className="group align-top">
                  <TableCell className="pt-3.5 text-center text-xs text-muted-foreground tabular">{i + 1}</TableCell>
                  <TableCell>
                    <TextCell control={control} index={i} field="item_code" label="item code" disabled={disabled} />
                  </TableCell>
                  <TableCell>
                    <TextCell control={control} index={i} field="description" label="description" disabled={disabled} />
                  </TableCell>
                  <TableCell>
                    <TextCell control={control} index={i} field="unit" label="unit" list={unitListId} disabled={disabled} />
                  </TableCell>
                  <TableCell>
                    <NumCell control={control} index={i} field="quantity" label="quantity" disabled={disabled} />
                  </TableCell>
                  <TableCell>
                    <NumCell control={control} index={i} field="estimated_rate" label="rate" disabled={disabled} />
                  </TableCell>
                  <TableCell>
                    <NumCell control={control} index={i} field="gst_pct" label="GST percent" disabled={disabled} />
                  </TableCell>
                  <TableCell className="pt-3.5 text-right font-medium tabular" data-testid={`boq-amount-${i}`}>
                    {inr2.format(row ? lineAmount(row) : 0)}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      <RowButton label={`Move line ${i + 1} up`} disabled={disabled || i === 0} onClick={() => move(i, i - 1)}>
                        <ArrowUp />
                      </RowButton>
                      <RowButton
                        label={`Move line ${i + 1} down`}
                        disabled={disabled || i === fields.length - 1}
                        onClick={() => move(i, i + 1)}
                      >
                        <ArrowDown />
                      </RowButton>
                      <RowButton
                        label={`Duplicate line ${i + 1}`}
                        disabled={disabled}
                        onClick={() => insert(i + 1, { ...(rows[i] ?? blankRow(i + 2)), line_no: i + 2 })}
                      >
                        <Copy />
                      </RowButton>
                      <RowButton label={`Remove line ${i + 1}`} disabled={disabled} onClick={() => remove(i)} danger>
                        <Trash2 />
                      </RowButton>
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
          {fields.length > 0 && (
            <TableFooter className="bg-muted/30">
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="text-right text-muted-foreground">
                  Subtotal (before GST)
                </TableCell>
                <TableCell className="text-right font-medium tabular" data-testid="boq-subtotal">
                  {inr2.format(totals.subtotal)}
                </TableCell>
                <TableCell />
              </TableRow>
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="text-right text-muted-foreground">
                  GST
                </TableCell>
                <TableCell className="text-right font-medium tabular" data-testid="boq-gst">
                  {inr2.format(totals.gst)}
                </TableCell>
                <TableCell />
              </TableRow>
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="text-right font-semibold">
                  Grand total
                </TableCell>
                <TableCell className="text-right text-base font-bold text-primary tabular" data-testid="boq-total">
                  {inr2.format(totals.total)}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>

      {errors && (
        <p className="text-sm text-destructive" role="alert">
          Some lines are incomplete: each needs a description, unit, quantity above zero and a rate.
        </p>
      )}

      {fields.length > 0 && ratio !== null && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          BOQ subtotal is
          <Badge variant={ratio > 110 || ratio < 80 ? "destructive" : "secondary"} className="tabular">
            {formatNumber(Math.round(ratio))}%
          </Badge>
          of the estimated value ({formatINR(estimatedValue)}).
          {(ratio > 110 || ratio < 80) && <span>Check quantities or the estimate before publishing.</span>}
        </div>
      )}
    </div>
  )
}

function RowButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  danger?: boolean
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          className={cn(danger && "hover:bg-destructive/10 hover:text-destructive")}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function PasteDialog({
  onImport,
  disabled,
}: {
  onImport: (text: string, mode: "append" | "replace") => number
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const id = useId()
  const preview = useMemo(() => parseTsv(text), [text])
  const totals = boqTotals(preview)
  const run = (mode: "append" | "replace") => {
    if (onImport(text, mode)) {
      setText("")
      setOpen(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={disabled}>
          <ClipboardPaste /> Paste from spreadsheet
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import BOQ lines</DialogTitle>
          <DialogDescription>
            Copy rows from Excel or Google Sheets. Columns: item code (optional), description, unit, quantity, rate,
            GST % (optional, 18 by default). A header row is skipped.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={id}>Spreadsheet rows</FieldLabel>
          <Textarea
            id={id}
            name="boq_paste"
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"C-101\tExcavation in soil\tCum\t1200\t185\t18\nC-102\tPCC 1:4:8\tCum\t300\t5200\t18"}
            className="font-mono text-xs"
          />
          <FieldDescription>
            {preview.length
              ? `${preview.length} ${preview.length === 1 ? "line" : "lines"} found · ${inr2.format(totals.total)} with GST`
              : "Nothing recognised yet."}
          </FieldDescription>
        </Field>
        {preview.length > 0 && (
          <div className="max-h-48 overflow-auto rounded-lg border text-xs">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">GST</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.slice(0, 20).map((r) => (
                  <TableRow key={r.line_no}>
                    <TableCell>{r.item_code}</TableCell>
                    <TableCell className="max-w-56 truncate">{r.description}</TableCell>
                    <TableCell>{r.unit}</TableCell>
                    <TableCell className="text-right tabular">{r.quantity}</TableCell>
                    <TableCell className="text-right tabular">{r.estimated_rate}</TableCell>
                    <TableCell className="text-right tabular">{r.gst_pct}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={!preview.length} onClick={() => run("replace")}>
            Replace all lines
          </Button>
          <Button type="button" disabled={!preview.length} onClick={() => run("append")}>
            Append {preview.length || ""} {preview.length === 1 ? "line" : "lines"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
