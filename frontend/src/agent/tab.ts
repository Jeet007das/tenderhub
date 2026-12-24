// One id per browser tab (it survives reloads of that tab, not new tabs). The agent's bot check, runs and
// tracking are bound to it, so a copied run ticket or session is useless in another tab.
const KEY = "th_agent_tab"

let memory: string | null = null

function newId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  }
}

export function tabId(): string {
  try {
    const stored = sessionStorage.getItem(KEY)
    if (stored) return stored
    const id = newId()
    sessionStorage.setItem(KEY, id)
    return id
  } catch {
    memory ??= newId()
    return memory
  }
}
