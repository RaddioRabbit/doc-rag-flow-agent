/**
 * Timeout Utilities
 * Simple request timeout control
 */

export interface TimeoutOptions {
  timeoutMs: number
  signal?: AbortSignal
  onTimeout?: () => void
}

export class TimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Operation timed out after ${timeoutMs}ms`)
    this.name = 'TimeoutError'
  }
}

/**
 * Creates a timeout promise that races with the main operation
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  return withTimeoutOptions(promise, { timeoutMs })
}

export function withTimeoutOptions<T>(
  promise: Promise<T>,
  options: TimeoutOptions
): Promise<T> {
  const { timeoutMs, signal, onTimeout } = options

  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.()
      reject(new TimeoutError(timeoutMs))
    }, timeoutMs)

    // Also abort on parent signal
    if (signal) {
      const abortHandler = () => {
        clearTimeout(timer)
        reject(new Error('Operation aborted'))
      }
      signal.addEventListener('abort', abortHandler, { once: true })
    }

    // Auto-cancel if promise completes
    promise.finally(() => clearTimeout(timer))
  })

  return Promise.race([promise, timeoutPromise])
}

/**
 * Makes a function cancellable with timeout
 */
export function createCancelable<TArgs extends any[], TReturn>(
  fn: (...args: TArgs) => TReturn | Promise<TReturn>,
  options: TimeoutOptions
): (...args: TArgs) => Promise<TReturn> {
  return async function timeoutWrapper(...args: TArgs): Promise<TReturn> {
    // Create abort controller
    const controller = new AbortController()
    
    const result = Promise.resolve(fn(...args))
    const withCancel = raceWithCancel(result, controller)
    
    return withTimeoutOptions(withCancel, {
      ...options,
      signal: controller.signal,
    })
  }
}

/**
 * Creates a promise that can be cancelled
 */
export function raceWithCancel<T>(
  promise: Promise<T>,
  controller: AbortController
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      controller.signal.removeEventListener('abort', onAbort)
      reject(new Error('Cancelled'))
    }
    
    // Wire up abort signal
    controller.signal.addEventListener('abort', onAbort)
    
    // Clean up when promise completes
    promise.finally(() => {
      controller.signal.removeEventListener('abort', onAbort)
    })
    
    // Forward promise result
    promise.then(resolve, reject)
  })
}

// Pre-configured timeout wrappers
export const timeout10s = <T>(promise: Promise<T>) => withTimeout(promise, 10000)
export const timeout30s = <T>(promise: Promise<T>) => withTimeout(promise, 30000)
export const timeout2m = <T>(promise: Promise<T>) => withTimeout(promise, 120000)
