/**
 * Converters Module Exports
 * Format conversion utilities (Office → PDF, Image → PNG)
 */

export * from './office_converter'

// Export convenience instance
import { OfficeConverter } from './office_converter'

export const defaultOfficeConverter = new OfficeConverter()
