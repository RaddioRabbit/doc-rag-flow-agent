import type { Tokenizer, ContextConfig, ContentItem, ContentSource, ContextExtractionResult } from './types';
import type { Chunk } from '../api/types';

/**
 * Context extractor for providing context to chunks and multimodal content
 * Supports multiple content formats and extraction strategies
 */
export class ContextExtractor {
  private config: ContextConfig;
  private tokenizer?: Tokenizer;

  constructor(config?: Partial<ContextConfig>, tokenizer?: Tokenizer) {
    this.config = {
      contextWindow: 1,
      contextMode: 'page',
      maxContextTokens: 2000,
      includeHeaders: true,
      includeCaptions: true,
      filterContentTypes: ['text'],
      contentFormat: 'auto',
      ...config,
    };
    this.tokenizer = tokenizer;
  }

  /**
   * Extract context for current item from content source
   */
  extractContext(
    contentSource: ContentSource,
    currentItemInfo: { currentIndex?: number; currentPage?: number },
    contentFormat?: string
  ): ContextExtractionResult {
    try {
      const format = contentFormat || this.config.contentFormat || 'auto';

      if (Array.isArray(contentSource)) {
        if (format === 'minerU') {
          return this.extractFromMinerUContent(contentSource as ContentItem[], currentItemInfo);
        } else {
          return this.extractFromGenericList(contentSource as any[], currentItemInfo);
        }
      } else if (typeof contentSource === 'string') {
        return this.extractFromTextSource(contentSource, currentItemInfo);
      } else if (typeof contentSource === 'object' && contentSource !== null) {
        return this.extractFromObjectSource(contentSource, currentItemInfo);
      }

      throw new Error(`Unsupported content source type: ${typeof contentSource}`);
    } catch (error) {
      console.error('Error extracting context:', error);
      return {
        context: '',
        source: { type: 'error', window: 0, itemCount: 0 },
        truncated: false,
        originalLength: 0,
        finalLength: 0,
      };
    }
  }

  /**
   * Extract context from MinerU-style content list
   */
  private extractFromMinerUContent(
    contentList: ContentItem[],
    currentItemInfo: { currentIndex?: number; currentPage?: number }
  ): ContextExtractionResult {
    if (this.config.contextMode === 'page') {
      return this.extractPageContext(contentList, currentItemInfo.currentPage || 0);
    } else {
      return this.extractChunkContext(contentList, currentItemInfo.currentIndex || 0);
    }
  }

  /**
   * Extract context based on page boundaries
   */
  private extractPageContext(
    contentList: ContentItem[],
    currentPage: number
  ): ContextExtractionResult {
    const windowSize = this.config.contextWindow;
    const startPage = Math.max(0, currentPage - windowSize);
    const endPage = currentPage + windowSize + 1;

    const contextTexts: string[] = [];
    const includedItems: ContentItem[] = [];

    for (const item of contentList) {
      const itemPage = item.pageIndex;
      const itemType = item.type;

      if (startPage <= itemPage && itemPage < endPage && this.shouldIncludeItem(itemType)) {
        const textContent = this.extractTextFromItem(item);
        if (textContent && textContent.trim()) {
          if (itemPage !== currentPage) {
            contextTexts.push(`[Page ${itemPage}] ${textContent}`);
          } else {
            contextTexts.push(textContent);
          }
          includedItems.push(item);
        }
      }
    }

    const originalContext = contextTexts.join('\n');
    return this.truncateContext(originalContext, includedItems.length, 'page');
  }

  /**
   * Extract context based on chunk boundaries
   */
  private extractChunkContext(
    contentList: ContentItem[],
    currentIndex: number
  ): ContextExtractionResult {
    const windowSize = this.config.contextWindow;
    const startIdx = Math.max(0, currentIndex - windowSize);
    const endIdx = Math.min(contentList.length, currentIndex + windowSize + 1);

    const contextTexts: string[] = [];
    const includedItems: ContentItem[] = [];

    for (let i = startIdx; i < endIdx; i++) {
      if (i !== currentIndex) {
        const item = contentList[i];
        if (this.shouldIncludeItem(item.type)) {
          const textContent = this.extractTextFromItem(item);
          if (textContent && textContent.trim()) {
            contextTexts.push(textContent);
            includedItems.push(item);
          }
        }
      }
    }

    const originalContext = contextTexts.join('\n');
    return this.truncateContext(originalContext, includedItems.length, 'chunk');
  }

  /**
   * Extract text content from a content item
   */
  private extractTextFromItem(item: ContentItem): string {
    switch (item.type) {
      case 'text':
        return this.config.includeHeaders && item.textLevel && item.textLevel > 0
          ? `${'#'.repeat(item.textLevel)} ${item.text || ''}`
          : item.text || '';

      case 'image':
        if (this.config.includeCaptions && item.imageCaption && item.imageCaption.length > 0) {
          return `[Image: ${item.imageCaption.join(', ')}]`;
        }
        break;

      case 'table':
        if (this.config.includeCaptions && item.tableCaption && item.tableCaption.length > 0) {
          return `[Table: ${item.tableCaption.join(', ')}]`;
        }
        break;

      default:
        break;
    }
    return '';
  }

  /**
   * Determine if an item should be included based on type filtering
   */
  private shouldIncludeItem(itemType: string): boolean {
    return this.config.filterContentTypes.includes(itemType);
  }

  /**
   * Extract context from generic list
   */
  private extractFromGenericList(
    list: any[],
    currentItemInfo: { currentIndex?: number; currentPage?: number }
  ): ContextExtractionResult {
    const currentIndex = currentItemInfo.currentIndex || 0;
    const windowSize = this.config.contextWindow;

    const startIdx = Math.max(0, currentIndex - windowSize);
    const endIdx = Math.min(list.length, currentIndex + windowSize + 1);

    const contextTexts: string[] = [];

    for (let i = startIdx; i < endIdx; i++) {
      if (i !== currentIndex) {
        const item = list[i];
        if (typeof item === 'string') {
          contextTexts.push(item);
        } else if (item?.text) {
          contextTexts.push(item.text);
        }
      }
    }

    const originalContext = contextTexts.join('\n');
    return this.truncateContext(originalContext, endIdx - startIdx - 1, 'chunk');
  }

  /**
   * Extract context from text source
   */
  private extractFromTextSource(
    text: string,
    _currentItemInfo: any
  ): ContextExtractionResult {
    // For plain text, return truncated version based on max tokens
    const trimmed = text.trim();
    return this.truncateContext(trimmed, 0, 'text', true);
  }

  /**
   * Extract context from object source
   */
  private extractFromObjectSource(
    obj: Record<string, any>,
    _currentItemInfo: any
  ): ContextExtractionResult {
    // Try to extract content from common fields
    const content = obj.content || obj.text || JSON.stringify(obj);
    return this.truncateContext(String(content), 0, 'object');
  }

  /**
   * Truncate context to max token limit
   */
  private truncateContext(
    context: string,
    itemCount: number,
    sourceType: string,
    alwaysTruncatable: boolean = false
  ): ContextExtractionResult {
    const originalLength = context.length;

    if (!context || (!alwaysTruncatable && context.length <= this.config.maxContextTokens)) {
      return {
        context,
        source: {
          type: sourceType,
          window: this.config.contextWindow,
          itemCount,
        },
        truncated: false,
        originalLength,
        finalLength: originalLength,
      };
    }

    if (this.tokenizer) {
      return this.truncateWithTokenizer(context, itemCount, sourceType, originalLength);
    } else {
      return this.truncateWithCharacterFallback(context, itemCount, sourceType, originalLength);
    }
  }

  /**
   * Truncate using tokenizer for accurate token counting
   */
  private truncateWithTokenizer(
    context: string,
    itemCount: number,
    sourceType: string,
    originalLength: number
  ): ContextExtractionResult {
    if (!this.tokenizer) {
      return this.truncateWithCharacterFallback(context, itemCount, sourceType, originalLength);
    }

    const tokens = this.tokenizer.encode(context);
    if (tokens.length <= this.config.maxContextTokens) {
      return {
        context,
        source: {
          type: sourceType,
          window: this.config.contextWindow,
          itemCount,
        },
        truncated: false,
        originalLength,
        finalLength: originalLength,
      };
    }

    const truncatedTokens = tokens.slice(0, this.config.maxContextTokens);
    let truncatedText = this.tokenizer.decode(truncatedTokens);

    // Try to end at a sentence boundary
    const lastPeriod = truncatedText.lastIndexOf('.');
    const lastNewline = truncatedText.lastIndexOf('\n');

    if (lastPeriod > truncatedText.length * 0.8) {
      truncatedText = truncatedText.substring(0, lastPeriod + 1);
    } else if (lastNewline > truncatedText.length * 0.8) {
      truncatedText = truncatedText.substring(0, lastNewline);
    } else {
      truncatedText += '...';
    }

    return {
      context: truncatedText,
      source: {
        type: sourceType,
        window: this.config.contextWindow,
        itemCount,
      },
      truncated: true,
      originalLength,
      finalLength: truncatedText.length,
    };
  }

  /**
   * Truncate using character fallback when no tokenizer available
   */
  private truncateWithCharacterFallback(
    context: string,
    itemCount: number,
    sourceType: string,
    originalLength: number
  ): ContextExtractionResult {
    const truncated = context.substring(0, this.config.maxContextTokens);

    const lastPeriod = truncated.lastIndexOf('.');
    const lastNewline = truncated.lastIndexOf('\n');

    let finalText: string;
    if (lastPeriod > truncated.length * 0.8) {
      finalText = truncated.substring(0, lastPeriod + 1);
    } else if (lastNewline > truncated.length * 0.8) {
      finalText = truncated.substring(0, lastNewline);
    } else {
      finalText = truncated + '...';
    }

    return {
      context: finalText,
      source: {
        type: sourceType,
        window: this.config.contextWindow,
        itemCount,
      },
      truncated: true,
      originalLength,
      finalLength: finalText.length,
    };
  }

  /**
   * Set content source for context extraction
   */
  setContentSource(contentSource: ContentSource, contentFormat?: string): void {
    // Store source for later extraction; actual extraction happens in extractContext
  }

  /**
   * Alias for extractContext to support alternate API
   */
  extractContent(
    contentSource: ContentSource,
    currentItemInfo: { currentIndex?: number; currentPage?: number }
  ): ContextExtractionResult {
    return this.extractContext(contentSource, currentItemInfo);
  }

  /**
   * Update configuration
   */
  updateConfig(updates: Partial<ContextConfig>): void {
    this.config = { ...this.config, ...updates };
  }

  /**
   * Get current configuration
   */
  getConfig(): ContextConfig {
    return { ...this.config };
  }

  /**
   * Set tokenizer for accurate token counting
   */
  setTokenizer(tokenizer: Tokenizer): void {
    this.tokenizer = tokenizer;
  }
}
