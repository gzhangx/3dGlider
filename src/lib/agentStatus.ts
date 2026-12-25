let lastError: string | null = null
const listeners = new Set<() => void>()

export function getAgentError(): string | null {
  return lastError
}

export function setAgentError(message: string | null): void {
  lastError = message
  for (const listener of listeners) listener()
}

export function subscribeAgentError(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
