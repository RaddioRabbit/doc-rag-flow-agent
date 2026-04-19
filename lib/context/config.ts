import type { ContextConfig } from './types';

/**
 * Get default context configuration from environment or sensible defaults
 */
export function getDefaultContextConfig(): ContextConfig {
  return {
    contextWindow: parseInt(process.env.CONTEXT_WINDOW || '1', 10),
    contextMode: (process.env.CONTEXT_MODE as 'page' | 'chunk') || 'page',
    maxContextTokens: parseInt(process.env.MAX_CONTEXT_TOKENS || '2000', 10),
    includeHeaders: process.env.INCLUDE_HEADERS !== 'false',
    includeCaptions: process.env.INCLUDE_CAPTIONS !== 'false',
    filterContentTypes: process.env.CONTEXT_FILTER_CONTENT_TYPES?.split(',') || ['text'],
    contentFormat: process.env.CONTENT_FORMAT || 'minerU',
  };
}

/**
 * Validate context configuration
 */
export function validateContextConfig(config: ContextConfig): boolean {
  if (config.contextWindow < 0) {
    throw new Error('contextWindow must be non-negative');
  }
  if (config.maxContextTokens < 100) {
    throw new Error('maxContextTokens too small, minimum is 100');
  }
  if (!['page', 'chunk'].includes(config.contextMode)) {
    throw new Error('contextMode must be "page" or "chunk"');
  }
  if (!config.filterContentTypes || config.filterContentTypes.length === 0) {
    throw new Error('filterContentTypes cannot be empty');
  }
  return true;
}
