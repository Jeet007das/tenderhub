import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { initials } from "@/lib/format"
import { useDocumentUrl } from "@/lib/queries"
import { cn } from "@/lib/utils"

export function UserAvatar({
  name,
  documentId,
  className,
}: {
  name?: string | null
  documentId?: string | null
  className?: string
}) {
  const { data } = useDocumentUrl(documentId)
  return (
    <Avatar className={cn("size-8", className)}>
      {data?.url && <AvatarImage src={data.url} alt={name ?? "Avatar"} className="object-cover" />}
      <AvatarFallback className="bg-gradient-to-br from-primary to-chart-5 text-xs font-semibold text-primary-foreground">
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  )
}
