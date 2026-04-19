import { ContextExtractor } from '../context/extractor';
import type { ContextConfig, ContentSource } from '../context/types';
import { getDefaultContextConfig } from '../context/config';
import { embedTexts } from '../api/embedding';
import { upsertVectors } from '../api/pinecone';
import type { EnhancedPineconeMetadata } from '../context/types';
import { Tokenizer, SimpleTokenizer, getGlobalTokenizer } from '../tokenizer';

/**
 * Base class for modal processors (images, tables, equations, etc.)
 * Provides context extraction capabilities and integration with the RAG pipeline
 */
export abstract class BaseModalProcessor {
  protected contextExtractor: ContextExtractor;
  protected config: ContextConfig;
  protected contentSource: ContentSource | null = null;
  protected contentFormat: string = 'auto';

  constructor(config?: Partial<ContextConfig>) {
    this.config = { ...getDefaultContextConfig(), ...config };
    const tokenizer = getGlobalTokenizer();
    this.contextExtractor = new ContextExtractor(this.config, tokenizer);
  }

  /**
   * Set content source for context extraction
   */
  setContentSource(contentSource: ContentSource, contentFormat?: string): void {
    this.contentSource = contentSource;
    this.contentFormat = contentFormat || 'auto';
    
    // Ensure extractor has the correct format configuration
    if (contentFormat) {
      this.contextExtractor.updateConfig({ contentFormat });
    }
    
    console.log(`[BaseModalProcessor] Content source set with format: ${this.contentFormat}`);
  }

  /**
   * Get context for a specific item
   */
  protected getContextForItem(itemInfo: { currentIndex?: number; currentPage?: number }): string {
    if (!this.contentSource) {
      console.warn('Content source not set, cannot extract context');
      return '';
    }
    
    const result = this.contextExtractor.extractContext(
      this.contentSource,
      itemInfo,
      this.contentFormat
    );
    
    return result.context || '';
  }

  /**
   * Generate description/entity info for modal content
   * Must be implemented by subclasses
   */
  abstract generateDescription(
    modalContent: any,
    currentItemInfo?: { currentIndex?: number; currentPage?: number }
  ): Promise<{ description: string; entityInfo: any }>;

  /**
   * Process modal content and create entity + chunk
   */
  async processModalContent(
    modalContent: any,
    documentId: string,
    chunkIndex: number,
    allChunks: EnhancedPineconeMetadata[]
  ): Promise<EnhancedPineconeMetadata | null> {
    try {
      // Generate enhanced description and entity info
      const { description, entityInfo } = await this.generateDescription(modalContent, {
        currentIndex: chunkIndex,
      });

      if (!description || !entityInfo) {
        console.warn('No description/entity info generated for modal content:', modalContent);
        return null;
      }

      // Create modal content chunk
      const modalChunk: EnhancedPineconeMetadata = {
        id: `${documentId}_modal_${chunkIndex}_${Date.now()}`,
        values: [], // Will be populated by embedding
        metadata: {
          documentId,
          chunkIndex,
          text: description,
          headings: [], // Modal chunks might not have hierarchical headings
          imageUrls: [],
          isMultimodalEnhanced: true,
          entityName: entityInfo.name,
          contentType: entityInfo.type,
          hasContext: false,
          contextSource: `modal_${entityInfo.type}`,
          metadataTimestamp: Date.now(),
        },
      };

      return modalChunk;
    } catch (error) {
      console.error('Error processing modal content:', error);
      return null;
    }
  }

  /**
   * Generate embedding for modal content
   */
  async generateEmbedding(text: string): Promise<number[] | null> {
    try {
      const embeddings = await embedTexts([text]);
      return embeddings?.[0] || null;
    } catch (error) {
      console.error('Error generating embedding for modal content:', error);
      return null;
    }
  }

  /**
   * Store modal content chunk in Pinecone
   */
  async storeChunk(chunk: EnhancedPineconeMetadata): Promise<boolean> {
    try {
      await upsertVectors([chunk]);
      return true;
    } catch (error) {
      console.error('Error storing modal chunk:', error);
      return false;
    }
  }
}

