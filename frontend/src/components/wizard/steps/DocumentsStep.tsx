import { FolderOpen, Save } from "lucide-react"

import { EmptyState } from "@/components/common/States"
import { Button } from "@/components/ui/button"

import { LinkedDocuments } from "../DocumentList"
import { Section } from "../Section"

export function DocumentsStep({
  tenderId,
  onSaveFirst,
  saving,
  disabled,
}: {
  tenderId?: string
  onSaveFirst: () => void
  saving?: boolean
  disabled?: boolean
}) {
  return (
    <Section
      title="Tender documents"
      icon={<FolderOpen />}
      description="NIT, drawings, specifications and the BOQ sheet. Files are public once the tender is published."
    >
      {tenderId ? (
        <LinkedDocuments
          kind="tender_document"
          entityType="tender"
          entityId={tenderId}
          readOnly={disabled}
          hint="PDF, DOCX, XLSX, PNG, JPEG or ZIP · up to 25 MB each"
        />
      ) : (
        <EmptyState
          icon={<Save />}
          title="Save the draft first"
          description="Documents attach to a saved tender. Saving needs only a title."
          action={
            <Button type="button" onClick={onSaveFirst} disabled={saving}>
              <Save /> Save draft
            </Button>
          }
        />
      )}
    </Section>
  )
}
