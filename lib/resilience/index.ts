/**
 * Resilience Module Exports
 * Centralized exports for retry, circuit breaker, and timeout utilities
 */

export * from './retry'
export * from './circuit_breaker'
export * from './timeout'

// Export convenience instances
import { CircuitBreaker } from './circuit_breaker'

export const minerUBreaker = CircuitBreaker.create('mineru-service', 3)
export const ocrBreaker = CircuitBreaker.create('ocr-service', 5)
export const converterBreaker = CircuitBreaker.create('converter', 3)
