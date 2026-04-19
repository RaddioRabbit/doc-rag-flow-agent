/**
 * Simple tokenizer for approximating token counts
 * Provides basic tokenization capabilities for context truncation
 */
export interface Tokenizer {
  encode(text: string): number[];
  decode(tokens: number[]): string;
  estimateTokenCount(text: string): number;
  truncate(text: string, maxTokens: number): string;
}

/**
 * Simple tokenizer implementation using character/word approximation
 * This is a fallback for when a real tokenizer is not available
 */
export class SimpleTokenizer implements Tokenizer {
  // Average characters per token (empirical estimate for English text)
  // GPT models: ~4 chars per token
  // Claude models: ~3.5 chars per token
  private avgCharsPerToken: number = 4.0;

  encode(text: string): number[] {
    if (!text) return [];

    // Simple tokenization: split by whitespace and punctuation
    // This is a very basic approximation
    const words = text.split(/\s+/).filter(word => word.length > 0);
    const tokens: number[] = [];

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      
      // Split long words into sub-tokens (approximation)
      if (word.length > 10) {
        // Long technical terms might be split
        const subTokens = Math.ceil(word.length / 8);
        for (let j = 0; j < subTokens; j++) {
          tokens.push(i * 1000 + j); // Unique token ID
        }
      } else {
        tokens.push(i); // Simple word index as token ID
      }
    }

    return tokens;
  }

  decode(tokens: number[]): string {
    // Since this is an approximation, return count info
    return `[${tokens.length} tokens (approx)]`;
  }

  estimateTokenCount(text: string): number {
    if (!text || text.length === 0) return 0;

    // Fast approximation based on character count
    const charCount = text.length;
    const estimatedTokens = Math.ceil(charCount / this.avgCharsPerToken);

    // Adjust for Chinese/Japanese characters (they may use more tokens)
    const cjkChars = (text.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]/g) || []).length;
    if (cjkChars > charCount * 0.3) {
      // For CJK-heavy text, use higher token-per-char ratio
      return Math.ceil(charCount * 0.8); // Rough estimate
    }

    return Math.max(1, estimatedTokens);
  }

  truncate(text: string, maxTokens: number): string {
    if (!text || this.estimateTokenCount(text) <= maxTokens) {
      return text;
    }

    // Try to truncate at sentence/paragraph boundaries for better semantic preservation
    const lines = text.split(/\n{2,}/); // Split by paragraphs
    let truncated = '';
    let currentTokenCount = 0;

    for (const line of lines) {
      const lineTokenCount = this.estimateTokenCount(line);
      
      if (currentTokenCount + lineTokenCount > maxTokens) {
        // Try to truncate within this line at sentence boundary
        const sentences = line.split(/[.!?]+\s+/);
        
        for (const sentence of sentences) {
          const sentenceTokenCount = this.estimateTokenCount(sentence + '.');
          
          if (currentTokenCount + sentenceTokenCount > maxTokens) {
            // Can't fit this sentence, time to exit
            break;
          }
          
          truncated += sentence + '. ';
          currentTokenCount += sentenceTokenCount;
        }
        break;
      }
      
      truncated += line + '\n\n';
      currentTokenCount += lineTokenCount;
    }

    // If we couldn't truncate at boundaries, do a simple character-based truncation
    if (truncated.length === 0 || this.estimateTokenCount(truncated) > maxTokens) {
      const maxChars = maxTokens * this.avgCharsPerToken;
      const simpleTruncated = text.substring(0, maxChars);
      
      // Try to end at a word boundary
      const lastSpace = simpleTruncated.lastIndexOf(' ');
      if (lastSpace > maxChars * 0.8) {
        return simpleTruncated.substring(0, lastSpace) + '...';
      }
      
      return simpleTruncated + '...';
    }

    truncated = truncated.trim();
    
    // Add truncation indicator if text was actually truncated
    const wasTruncated = truncated.length < text.length;
    return wasTruncated ? truncated + '...' : truncated;
  }
}

/**
 * Globally shared tokenizer instance to avoid multiple instantiations
 */
let globalTokenizer: Tokenizer | null = null;

export function getGlobalTokenizer(): Tokenizer {
  if (!globalTokenizer) {
    globalTokenizer = new SimpleTokenizer();
  }
  return globalTokenizer;
}

export function setGlobalTokenizer(tokenizer: Tokenizer): void {
  globalTokenizer = tokenizer;
}

/**
 * Token count utility functions
 */
export function countTokens(text: string, tokenizer?: Tokenizer): number {
  const actualTokenizer = tokenizer || getGlobalTokenizer();
  return actualTokenizer.estimateTokenCount(text);
}

export function truncateText(text: string, maxTokens: number, tokenizer?: Tokenizer): string {
  const actualTokenizer = tokenizer || getGlobalTokenizer();
  return actualTokenizer.truncate(text, maxTokens);
}

export function isTokenLimitExceeded(text: string, maxTokens: number, tokenizer?: Tokenizer): boolean {
  const actualTokenizer = tokenizer || getGlobalTokenizer();
  return actualTokenizer.estimateTokenCount(text) > maxTokens;
}
