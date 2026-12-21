// Cancellation: a new request of a kind cancels the previous one of that kind, and a project switch
// cancels everything.

export class CancelScope {
  private readonly running = new Map<string, AbortController>()

  /** Starts `kind`, aborting its previous run. The signal also follows `outer` (the request's own). */
  begin(kind: string, outer?: AbortSignal): AbortSignal {
    this.running.get(kind)?.abort()
    const controller = new AbortController()
    this.running.set(kind, controller)
    if (outer) {
      if (outer.aborted) controller.abort()
      else outer.addEventListener('abort', () => controller.abort(), { once: true })
    }
    return controller.signal
  }

  /** Marks `kind` finished if `signal` is still its current run. */
  end(kind: string, signal: AbortSignal): void {
    const current = this.running.get(kind)
    if (current && current.signal === signal) this.running.delete(kind)
  }

  /** Aborts every running kind. */
  abortAll(): void {
    for (const controller of this.running.values()) controller.abort()
    this.running.clear()
  }

  get size(): number {
    return this.running.size
  }
}

export class CancelledError extends Error {
  readonly code = 'cancelled'
  constructor() {
    super('Cancelled by a newer request')
  }
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new CancelledError()
}
