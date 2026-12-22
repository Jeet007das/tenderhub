import type { ReactNode } from "react"
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react"
import { useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

import { EmptyState } from "./States"

export interface Column<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  className?: string
  headerClassName?: string
  sortable?: boolean
}

export interface SortState {
  key: string
  dir: "asc" | "desc"
}

/** Server-driven table: the caller owns paging and sorting state. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  empty,
  rowHref,
  onRowClick,
  sort,
  onSortChange,
  className,
}: {
  columns: Column<T>[]
  rows: T[] | undefined
  rowKey: (row: T) => string
  loading?: boolean
  empty?: ReactNode
  rowHref?: (row: T) => string
  onRowClick?: (row: T) => void
  sort?: SortState
  onSortChange?: (sort: SortState) => void
  className?: string
}) {
  const navigate = useNavigate()
  const clickable = Boolean(rowHref || onRowClick)
  return (
    <div className={cn("overflow-hidden rounded-xl border bg-card", className)}>
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow className="hover:bg-transparent">
            {columns.map((col) => (
              <TableHead key={col.key} className={cn("h-11 text-xs font-semibold uppercase tracking-wide", col.headerClassName)}>
                {col.sortable && onSortChange ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 hover:text-foreground"
                    onClick={() =>
                      onSortChange({
                        key: col.key,
                        dir: sort?.key === col.key && sort.dir === "desc" ? "asc" : "desc",
                      })
                    }
                  >
                    {col.header}
                    {sort?.key === col.key ? (
                      sort.dir === "desc" ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />
                    ) : (
                      <ChevronsUpDown className="size-3 opacity-50" />
                    )}
                  </button>
                ) : (
                  col.header
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading &&
            Array.from({ length: 6 }, (_, i) => (
              <TableRow key={`s${i}`}>
                {columns.map((col) => (
                  <TableCell key={col.key}>
                    <Skeleton className="h-5 w-full max-w-40" />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          {!loading &&
            rows?.map((row) => (
              <TableRow
                key={rowKey(row)}
                className={cn(clickable && "cursor-pointer")}
                onClick={() => {
                  if (onRowClick) onRowClick(row)
                  else if (rowHref) navigate(rowHref(row))
                }}
              >
                {columns.map((col) => (
                  <TableCell key={col.key} className={col.className}>
                    {col.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
        </TableBody>
      </Table>
      {!loading && rows?.length === 0 && (
        <div className="p-6">{empty ?? <EmptyState title="Nothing here yet" className="border-0" />}</div>
      )}
    </div>
  )
}

export function PageControls({
  page,
  pageSize,
  total,
  onPageChange,
  className,
}: {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  className?: string
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <div className={cn("flex items-center justify-between gap-4 py-3 text-sm text-muted-foreground", className)}>
      <span className="tabular">
        {formatNumber(from)}–{formatNumber(to)} of {formatNumber(total)}
      </span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft /> Previous
        </Button>
        <span className="tabular">
          Page {page} of {pages}
        </span>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPageChange(page + 1)}>
          Next <ChevronRight />
        </Button>
      </div>
    </div>
  )
}
