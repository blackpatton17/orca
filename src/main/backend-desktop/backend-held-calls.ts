import type { BackendPortRpcCallOptions } from '#shared/backend/backend-port-rpc'
import { backendRoleMessages, isBackendUnavailable } from './backend-supervisor-state'

export type BackendControlCallOptions = BackendPortRpcCallOptions & {
  /** Waits out an outage while the call was never sent. Leave unset for state that is sent again on return. */
  holdUntilBack?: true
}

const HOLD_LIMIT_MS = 20_000
/** The control lane's own queue limit, so every held change can go out on return. */
const MAX_HELD_CHANGES = 256
/** Starts in a row that never get ready, and ready cores one call may lose. */
const MAX_LOSSES = 3

type HeldCall = { isRead: boolean; finish: (retry: boolean) => void }

/** Calls that wait for the next ready core, released first in, first out. Reads repeat; a change goes out once. */
export class BackendHeldCalls {
  private readonly held = new Set<HeldCall>()
  private heldChanges = 0
  private away = false
  private changesRefused = false
  private failedStarts = 0
  private deadline: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly core: { isRunning(): boolean; isReady(): boolean; control(): object | null }
  ) {}

  onLost(wasReady: boolean): void {
    if (!wasReady && ++this.failedStarts === MAX_LOSSES) {
      this.refuse(true)
    }
    this.begin()
  }

  onReady(): void {
    clearTimeout(this.deadline)
    this.away = this.changesRefused = false
    this.failedStarts = 0
    this.release(true, true)
  }

  /** Until the next ready core, changes fail as they do without a hold. */
  refuse(includeReads: boolean): void {
    this.changesRefused = true
    this.release(false, includeReads)
  }

  /** Null when nothing has to wait. */
  untilBack(): Promise<void> | null {
    return this.mustWait(false) ? this.wait(false) : null
  }

  async run(
    isRead: boolean,
    options: BackendPortRpcCallOptions | undefined,
    signal: AbortSignal | undefined,
    send: (options: BackendPortRpcCallOptions, again: boolean) => Promise<unknown>
  ): Promise<unknown> {
    let attempts = 0
    let again = false
    const dispatch = options?.dispatch ?? {}
    for (;;) {
      signal?.throwIfAborted()
      if (this.mustWait(isRead)) {
        again = true
        await this.wait(isRead, signal)
      }
      const control = this.core.control()
      const wasReady = this.core.isReady()
      delete dispatch.sent
      try {
        return await send({ ...options, dispatch }, again)
      } catch (error) {
        // A read or an unsent change can take down every healthy replacement.
        again = true
        if (wasReady || dispatch.sent) {
          attempts++
        }
        if (
          !isBackendUnavailable(error) ||
          'code' in error || // the core answered
          !this.core.isRunning() ||
          signal?.aborted ||
          (dispatch.sent && !isRead) ||
          attempts >= MAX_LOSSES ||
          this.isRefused(isRead)
        ) {
          throw error
        }
        // A stalled port closes before the child exits.
        if (control && this.core.control() === control) {
          this.begin()
        }
      }
    }
  }

  private begin(): void {
    if (!this.away) {
      this.away = true
      this.deadline = setTimeout(() => this.refuse(false), HOLD_LIMIT_MS)
    }
  }

  private isRefused(isRead: boolean): boolean {
    return isRead ? this.failedStarts >= MAX_LOSSES : this.changesRefused
  }

  private mustWait(isRead: boolean): boolean {
    return this.away && this.core.isRunning() && !this.isRefused(isRead)
  }

  private release(retry: boolean, includeReads: boolean): void {
    for (const call of this.held) {
      if (includeReads || !call.isRead) {
        call.finish(retry)
      }
    }
  }

  private wait(isRead: boolean, signal?: AbortSignal): Promise<void> {
    const disconnected = (): Error => new Error(backendRoleMessages('runtime').disconnected)
    if (!isRead && this.heldChanges >= MAX_HELD_CHANGES) {
      return Promise.reject(disconnected())
    }
    return new Promise((resolve, reject) => {
      const abort = (): void => call.finish(false)
      const call: HeldCall = {
        isRead,
        finish: (retry) => {
          this.held.delete(call)
          this.heldChanges -= isRead ? 0 : 1
          signal?.removeEventListener('abort', abort)
          if (retry) {
            resolve()
          } else {
            reject(disconnected())
          }
        }
      }
      this.held.add(call)
      this.heldChanges += isRead ? 0 : 1
      signal?.addEventListener('abort', abort, { once: true })
    })
  }
}
