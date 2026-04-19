/**
 * Configuration for context extraction
 */
export interface ContextConfig {
  /** Window size for context extraction (pages/chunks) */
  contextWindow: number;
  
  /** Context extraction mode: 'page' or 'chunk' */
  contextMode: 'page' | 'chunk';
  
  /** Maximum tokens for extracted context */
  maxContextTokens: number;
  
  /** Include headers/titles in context */
  includeHeaders: boolean;
  
  /** Include image/table captions in context */
  includeCaptions: boolean;
  
  /** Content types to include in context extraction */
  filterContentTypes: string[];
  
  /** Content format hint: 'minerU', 'text', 'auto' */
  contentFormat?: string;
}

/**
 * Content item from parsed documents (MinerU-like format)
 */
export interface ContentItem {
  /** Page index */
  pageIndex: number;
  
  /** Content type: 'text', 'image', 'table', etc. */
  type: string;
  
  /** Text content for text items */
  text?: string;
  
  /** Header level for text items (1-6) */
  textLevel?: number;
  
  /** Image captions */
  imageCaption?: string[];
  
  /** Image path */
  imgPath?: string;
  
  /** Table captions */
  tableCaption?: string[];
  
  /** Table body content */
  tableBody?: string;
  
  /** Item index in content list */
  index?: number;
}

import type { Tokenizer } from '../tokenizer';
export type { Tokenizer } from '../tokenizer';

export type ContentSource = ContentItem[] | string | Record<string, any>;

export interface ContextExtractionResult {
  context: string;
  source: {
    type: string;
    window: number;
    itemCount: number;
  };
  truncated: boolean;
  originalLength: number;
  finalLength: number;
}

// Metadata types for pinecone chunks
export interface EnhancedPineconeMetadata {
  id: string;
  values: number[];
  metadata: {
    documentId: string;
    chunkIndex: number;
    text: string;
    headings: string[];
    imageUrls: string[];
    isMultimodalEnhanced: boolean;
    entityName: string;
    contentType: string;
    hasContext: boolean;
    contextSource?: string;
    metadataTimestamp: number;
    equationNumber?: string;
  };
}

export type ChunkWithContext = {
  text: string;
  headings: string[];
  context: string;
  hasContext: boolean;
  contextSource?: string;
};
