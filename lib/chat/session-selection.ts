export interface RestorableSession {
  id: string
  updated_at: string
  created_at?: string
  message_count?: number
}

function getSessionTimestamp(session: RestorableSession): number {
  const updated = Date.parse(session.updated_at)
  if (!Number.isNaN(updated)) return updated

  if (session.created_at) {
    const created = Date.parse(session.created_at)
    if (!Number.isNaN(created)) return created
  }

  return 0
}

export function pickSessionToRestore<T extends RestorableSession>(
  sessions: T[],
  preferredSessionId?: string | null
): T | undefined {
  if (sessions.length === 0) return undefined

  if (preferredSessionId) {
    const preferred = sessions.find(
      (session) => session.id === preferredSessionId
    )
    if (preferred) return preferred
  }

  const nonEmpty = sessions
    .filter((session) => (session.message_count ?? 0) > 0)
    .sort((a, b) => getSessionTimestamp(b) - getSessionTimestamp(a))

  return nonEmpty[0] ?? sessions[0]
}
