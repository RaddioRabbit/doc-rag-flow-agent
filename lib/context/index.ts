/**
 * Context Extraction Module
 * Provides context-aware processing for RAG systems
 */

export { ContextExtractor } from './extractor';
export { getDefaultContextConfig, validateContextConfig } from './config';

export type {
  ContextConfig,
  ContentItem,
  ContextExtractionResult,
  EnhancedPineconeMetadata,
  ContentSource,
  Tokenizer,
} from './types';

export type { ChunkWithContext } from './types';
export type { EnhancedPineconeMetadata as ContextEnhancedPineconeMetadata } from './types';
