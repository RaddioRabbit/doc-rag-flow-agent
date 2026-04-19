import { BaseModalProcessor } from './base';
import { describeTableImage } from '../api/vision';
import { readFile } from 'fs/promises';
import { join, parse } from 'path';
import { downloadFile, getParsedImagePath } from '@/lib/supabase/storage';

/**
 * Image modal processor for handling images in documents
 * Uses vision models to describe images with context
 */
export class ImageProcessor extends BaseModalProcessor {
  private documentId: string;
  private imageBaseDir: string;

  constructor(documentId: string, imageBaseDir: string) {
    super();
    this.documentId = documentId;
    this.imageBaseDir = imageBaseDir;
  }

  /**
   * Resolve image buffer from local disk or Supabase Storage
   */
  private async resolveImageBuffer(imageFileName: string): Promise<Buffer> {
    // Try local path first (legacy compatibility)
    const localPath = join(this.imageBaseDir, imageFileName);
    try {
      return await readFile(localPath);
    } catch {
      // Fallback to Supabase Storage
      const storagePath = getParsedImagePath(this.documentId, parse(imageFileName).base);
      return await downloadFile(storagePath);
    }
  }

  /**
   * Process image file from document
   */
  async processImageFile(imageFileName: string, surroundingText?: string): Promise<{ description: string; entityInfo: any } | null> {
    try {
      const imageBuffer = await this.resolveImageBuffer(imageFileName);
      const base64 = imageBuffer.toString('base64');

      // Determine MIME type from extension
      const mimeType = this.getMimeType(imageFileName);
      if (!mimeType) {
        throw new Error(`Unsupported image format: ${imageFileName}`);
      }

      // Build prompt with context
      const prompt = this.buildImagePrompt(surroundingText);
      const description = await describeTableImage(base64, mimeType, prompt);

      if (!description) {
        return null;
      }

      return {
        description: `### Image

**Image**: ${imageFileName}
**Description**: ${description}
${surroundingText ? `\n**Context**: ${surroundingText}` : ''}`,
        entityInfo: {
          name: `image_${imageFileName.replace(/[^a-zA-Z0-9]/g, '_')}`,
          type: 'image',
          location: imageFileName,
        },
      };
    } catch (error) {
      console.error(`Error processing image ${imageFileName}:`, error);
      return null;
    }
  }

  /**
   * Generate description and entity info for modal content
   */
  async generateDescription(modalContent: any): Promise<{ description: string; entityInfo: any }> {
    if (typeof modalContent === 'string') {
      return {
        description: `### Image

${modalContent}`,
        entityInfo: {
          name: 'image_content',
          type: 'image',
        },
      };
    }

    const { imageFileName, surroundingText } = modalContent;
    return (await this.processImageFile(imageFileName, surroundingText)) || {
      description: `### Image

**Image**: ${imageFileName || 'unknown'}
**Note**: Unable to process image`,
      entityInfo: {
        name: 'unknown_image',
        type: 'image',
      },
    };
  }

  /**
   * Build enhanced prompt for image description
   */
  private buildImagePrompt(surroundingText?: string): string {
    if (!surroundingText) {
      return 'Describe this image in detail, focusing on its content, purpose, and relevance to the document.';
    }

    return `Based on the following context from the document:

"""${surroundingText.substring(0, 500)}"""

Describe this image in detail, focusing on:
1. What the image depicts
2. Its relationship to the surrounding context
3. Visual elements and details
4. Purpose or significance in the document`;
  }

  /**
   * Get MIME type from file extension
   */
  private getMimeType(fileName: string): string | null {
    const ext = fileName.split('.').pop()?.toLowerCase();
    const mimeTypes: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
    };
    return mimeTypes[ext!] || null;
  }
}
