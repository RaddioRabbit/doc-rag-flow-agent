/**
 * Retry Decorator
 * Port of RAG-Anything Python retry/ async_retry to TypeScript
 * Provides exponential backoff with jitter for transient failures
 */

export interface RetryConfig {
  maxAttempts: number
  baseDelayMs: number
  maxDelayMs: number
  exponentialBase?: number
  jitter?: boolean
  retryableExceptions?: Array<string>
  onRetry?: (error: Error, attempt: number, delayMs: number) => void | Promise<void>
}

const defaultRetryConfig: Required<RetryConfig> = {
  maxAttempts: 3,
  baseDelayMs: 1000,
  maxDelayMs: 60000,
  exponentialBase: 2.0,
  jitter: true,
  retryableExceptions: ['Error', 'TimeoutError', 'NetworkError'],
  onRetry: () => {},
}

/**
 * Retries a synchronous function with exponential backoff
 */
export function withRetry<TArgs extends any[], TReturn>(
  fn: (...args: TArgs) => TReturn,
  config: Partial<RetryConfig> = {}
): (...args: TArgs) => Promise<TReturn> {
  const cfg = { ...defaultRetryConfig, ...config }
  
  return async function retryWrapper(...args: TArgs): Promise<TReturn> {
    let lastError: Error | null = null
    
    for (let attempt = 1; attempt <= cfg.maxAttempts; attempt++) {
      try {
        console.log(`[Retry] Attempt ${attempt}/${cfg.maxAttempts}`)
        return await fn(...args)
      } catch (error) {
        const errorObj = error instanceof Error ? error : new Error(String(error))
        
        // Check if error is retryable
        const errorName = errorObj.name || 'Error'
        if (!cfg.retryableExceptions.includes(errorName)) {
          console.log(`[Retry] Non-retryable error: ${errorName}, throwing immediately`)
          throw errorObj
        }
        
        lastError = errorObj
        
        if (attempt === cfg.maxAttempts) {
          console.error(`[Retry] Exhausted ${cfg.maxAttempts} attempts, throwing`) 
          throw errorObj
        }
        
        // Calculate delay
        const baseDelay = cfg.baseDelayMs * Math.pow(cfg.exponentialBase, attempt - 1)
        const cappedDelay = Math.min(baseDelay, cfg.maxDelayMs)
        const jitter = cfg.jitter ? Math.random() * cappedDelay * 0.3 : 0
        const delayMs = Math.floor(cappedDelay + jitter)
        
        console.warn(`[Retry] Attempt ${attempt} failed: ${errorObj.message}`)
        
        // Call onRetry hook
        if (cfg.onRetry) {
          const hookResult = cfg.onRetry(errorObj, attempt, delayMs)
          if (hookResult instanceof Promise) {
            await hookResult
          }
        }
        
        console.log(`[Retry] Waiting ${delayMs}ms before next attempt...`)
        await sleep(delayMs)
      }
    }
    
    // Should never reach here
    throw lastError || new Error('Retry logic error')
  }
}

/**
 * Retry with specific decorator pattern
 */
export function retry(config: Partial<RetryConfig> = {}) {
  return function <TArgs extends any[], TReturn>(
    target: (...args: TArgs) => TReturn | Promise<TReturn>
  ) {
    return withRetry(target as any, config)
  }
}

/**
 * @deprecated Use withRetry instead
 * Wraps an async function with retry logic
 */
export function asyncRetry<TArgs extends any[], TReturn>(
  fn: (...args: TArgs) => Promise<TReturn>,
  config: Partial<RetryConfig> = {}
): (...args: TArgs) => Promise<TReturn> {
  return withRetry(fn as any, config)
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// Default transient exceptions that are safe to retry
// Mirrors RAG-Anything Python defaults
export const DEFAULT_RETRYABLE_EXCEPTIONS = [
  'Error', 'TimeoutError', 'NetworkError',
  'ConnectionError', 'RequestTimeout', 'FetchError'
]
