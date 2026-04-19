/**
 * Circuit Breaker
 * Port of RAG-Anything Python CircuitBreaker to TypeScript
 * Prevents cascading failures by temporarily blocking calls after threshold
 */

export interface CircuitBreakerConfig {
  failureThreshold: number
  resetTimeoutMs: number
  name?: string
  failureExceptions?: Array<string | Function>
  onStateChange?: (oldState: string, newState: string) => void
}

export class CircuitBreakerStateChange extends Error {
  constructor(public oldState: string, public newState: string) {
    super(`Circuit breaker state changed: ${oldState} → ${newState}`)
  }
}

/**
 * CircuitBreaker - Prevents cascading failures
 */
export class CircuitBreaker {
  private failureCount = 0
  private lastFailureTime = 0
  private state: 'closed' | 'open' | 'half-open' = 'closed'
  private resetTimer: NodeJS.Timeout | null = null
  private lock = false // Simple lock for single-flight behavior
  
  private readonly config: Required<CircuitBreakerConfig>

  constructor(config: Partial<CircuitBreakerConfig> = {}) {
    this.config = {
      failureThreshold: 5,
      resetTimeoutMs: 60000, // 1 minute
      name: 'default',
      failureExceptions: ['Error', 'TimeoutError'],
      onStateChange: () => {},
      ...config,
    }
  }

  /**
   * Get current state of circuit breaker
   */
  getState(): 'closed' | 'open' | 'half-open' {
    // Check if we should transition from open → half-open
    if (this.state === 'open') {
      const timeSinceFailure = Date.now() - this.lastFailureTime
      if (timeSinceFailure >= this.config.resetTimeoutMs) {
        this.transitionTo('half-open')
      }
    }
    
    return this.state
  }

  /**
   * Get failure count for monitoring
   */
  getFailureCount(): number {
    return this.failureCount
  }

  /**
   * Record a successful call
   */
  recordSuccess(): void {
    console.log(`[CircuitBreaker] ${this.config.name} - Success recorded`)
    this.reset()
  }

  /**
   * Record a failed call (may open circuit)
   */
  recordFailure(error?: Error): void {
    console.warn(`[CircuitBreaker] ${this.config.name} - Failure recorded`)
    this.failureCount++
    this.lastFailureTime = Date.now()

    if (this.failureCount >= this.config.failureThreshold) {
      console.error(`[CircuitBreaker] ${this.config.name} - Opening circuit after ${this.failureCount} failures`)
      this.transitionTo('open')
    }
  }

  /**
   * Wrap a function with circuit breaker protection
   */
  wrap<TArgs extends any[], TReturn>(
    fn: (...args: TArgs) => TReturn | Promise<TReturn>
  ): (...args: TArgs) => Promise<TReturn> {
    return async (...args: TArgs): Promise<TReturn> => {
      // Check if circuit is open
      const state = this.getState()
      
      if (state === 'open') {
        const timeSinceFailure = Date.now() - this.lastFailureTime
        const remaining = Math.max(0, this.config.resetTimeoutMs - timeSinceFailure)
        throw new Error(
          `Circuit breaker '${this.config.name}' is open (remaining: ${remaining}ms)`
        )
      }
      
      // For half-open state, allow single-flight trial call
      if (state === 'half-open') {
        if (this.lock) {
          throw new Error(
            `Circuit breaker '${this.config.name}' is half-open - trial in progress`
          )
        }
        this.lock = true
      }

      try {
        const result = await fn(...args)
        this.recordSuccess()
        return result
      } catch (error) {
        // Check if this error should count as a "failure"
        const shouldCountAsFailure = this.isFailureException(error)
        
        if (shouldCountAsFailure) {
          this.recordFailure(error as Error)
        } else {
          // Non-failure exceptions (e.g., TypeError) don't open circuit
          console.log(`[CircuitBreaker] Ignoring non-failure exception: ${error}`)
          
          // Clear lock in half-open state
          if (this.state === 'half-open') {
            this.lock = false
          }
        }
        
        throw error
      }
    }
  }

  /**
   * Check if this should consider an error a "failure"
   */
  private isFailureException(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false
    const errorName = (error as any).name || 'Error'
    
    return this.config.failureExceptions?.includes(errorName) || 
           this.config.failureExceptions?.includes(error.constructor) ||
           false
  }

  private transitionTo(newState: 'closed' | 'open' | 'half-open'): void {
    console.log(`[CircuitBreaker] ${this.config.name} - ${this.state} → ${newState}`)
    
    const oldState = this.state
    this.state = newState
    
    // Clear lock when transitioning
    if (newState !== 'half-open') {
      this.lock = false
    }
    
    // Clear timer if present
    if (this.resetTimer) {
      clearTimeout(this.resetTimer)
      this.resetTimer = null
    }

    // Notify observers
    if (this.config.onStateChange) {
      this.config.onStateChange(oldState, newState)
    }
  }

  private reset(): void {
    this.failureCount = 0
    this.lastFailureTime = 0
    
    if (this.state !== 'closed') {
      this.transitionTo('closed')
    }
  }

  // Utility to create circuit breaker with default config
  static create(name: string, threshold: number = 5): CircuitBreaker {
    return new CircuitBreaker({
      name,
      failureThreshold: threshold,
    })
  }
}

// Example: Create a circuit breaker for MinerU API calls
export const minerUCircuitBreaker = CircuitBreaker.create('mineru-api', 3)

// Example: Create a circuit breaker for OCR operations  
export const ocrCircuitBreaker = CircuitBreaker.create('ocr-service', 5)
