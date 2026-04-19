/**
 * PaddleOCR Parser - Last-resort OCR fallback parser
 * Port of RAG-Anything Python PaddleOCRParser with TypeScript adaptations
 * Uses Tesseract.js for browser/Node.js compatibility
 */

import { IParser, ParseOptions, ParseResult, ContentItem } from './base_parser'
import { readFile } from 'fs/promises'
import path from 'path'

// Optional: Use Tesseract.js for OCR (npm install tesseract.js)
// If you don't want to add this dependency, this parser will fail gracefully
let Tesseract: any = null
try {
  Tesseract = require('tesseract.js')
  console.log('[PaddleOCRParser] Tesseract.js loaded successfully')
} catch (e) {
  console.warn('[PaddleOCRParser] Tesseract.js not available. OCR functions will return fallback text.')
}

export interface PaddleOCRConfig {
  defaultLang?: string
  enableTableOCR?: boolean
  enableEquationOCR?: boolean
}

export class PaddleOCRParser implements IParser {
  private config: Required<PaddleOCRConfig>
  private ocrInstance: any = null

  constructor(config: PaddleOCRConfig = {}) {
    this.config = {
      defaultLang: config.defaultLang || 'eng',
      enableTableOCR: config.enableTableOCR ?? false,
      enableEquationOCR: config.enableEquationOCR ?? false,
    }
  }

  async parseDocument(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    const ext = path.extname(filePath).toLowerCase()
    
    // Handle based on extension
    if (ext === '.pdf') {
      return this.parsePdf(filePath, options)
    } else if (['.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif', '.gif', '.webp'].includes(ext)) {
      return this.parseImage(filePath, options)
    } else {
      return {
        success: false,
        error: `Unsupported format for OCR: ${ext}`,
        degradationPath: ['paddleocr-unsupported-format'],
      }
    }
  }

  async parsePdf(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    if (!Tesseract) {
      return this.createFallbackResult(filePath, 'PDF', 0)
    }

    try {
      console.log(`[PaddleOCRParser] Starting OCR for PDF: ${path.basename(filePath)}`)
      const buffer = await readFile(filePath)
      
      // Tesseract.js can process PDFs directly by rendering to images then OCR
      const result = await Tesseract.recognize(buffer, options?.lang || this.config.defaultLang, {
        // Increase DPI for better quality (slower but more accurate)
        tessjs_pdf_quality: 300,
        // Use single column layout analysis
        tessedit_pageseg_mode: '1',
      })

      const pages: ContentItem[] = (result.data.pages || []).map((page: any, idx: number) => ({
        type: 'text',
        text: page.text || '',
        page_idx: idx,
        // Attach OCR confidence data
        metadata: {
          confidence: page.confidence,
          blocks: page.blocks?.length || 0,
          paragraphs: page.paragraphs?.length || 0,
        },
      }))

      const extractedText = pages.map(p => p.text).join('\n\n---\n\n')

      return {
        success: true,
        content: pages.length > 0 ? pages : [{
          type: 'text',
          text: result.data.text || '',
          page_idx: 0,
        }],
        extractedText,
        degraded: true,
        degradationPath: ['paddleocr-pdf'],
        format: 'ocr-pdf',
      }
    } catch (error) {
      console.error('[PaddleOCRParser] PDF OCR failed:', error)
      return {
        success: false,
        error: `PDF OCR failed: ${error}`,
        degradationPath: ['paddleocr-pdf-failed'],
      }
    }
  }

  async parseImage(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    if (!Tesseract) {
      return this.createFallbackResult(filePath, 'Image', 0)
    }

    try {
      console.log(`[PaddleOCRParser] Starting OCR for image: ${path.basename(filePath)}`)
      const buffer = await readFile(filePath)
      
      const result = await Tesseract.recognize(buffer, options?.lang || this.config.defaultLang, {
        // Use LSTM neural net for modern OCR
        tessedit_ocr_engine_mode: '2',
        // Auto page segmentation mode
        tessedit_pageseg_mode: options?.method === 'ocr' ? '11' : '3',
      })

      const extractedText = result.data.text || ''

      return {
        success: true,
        content: [{
          type: 'text',
          text: extractedText,
          page_idx: 0,
          bbox: result.data.words ? this.extractBoundingBox(result.data.words) : undefined,
        }],
        extractedText,
        degraded: true,
        degradationPath: ['paddleocr-image'],
        format: 'ocr-image',
      }
    } catch (error) {
      console.error('[PaddleOCRParser] Image OCR failed:', error)
      return {
        success: false,
        error: `Image OCR failed: ${error}`,
        degradationPath: ['paddleocr-image-failed'],
      }
    }
  }

  async parseText(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    return {
      success: false,
      error: 'Use DoclingParser for text files',
      degradationPath: ['paddleocr-text-redirect'],
    }
  }

  supportsNativeOffice(): boolean {
    return false // OCR doesn't natively support Office formats
  }

  async checkInstallation(): Promise<boolean> {
    return Tesseract !== null
  }

  private async initOCR(): Promise<void> {
    if (!this.ocrInstance && Tesseract) {
      this.ocrInstance = await Tesseract.createWorker()
    }
  }

  private extractBoundingBox(words: any[]): number[] | undefined {
    if (!words || words.length === 0) return undefined
    
    const bbox = words.reduce((acc, word) => {
      const bbox = word.bbox
      if (!bbox) return acc
      
      return {
        x0: Math.min(acc.x0, bbox.x0),
        y0: Math.min(acc.y0, bbox.y0),
        x1: Math.max(acc.x1, bbox.x1),
        y1: Math.max(acc.y1, bbox.y1),
      }
    }, { x0: Infinity, y0: Infinity, x1: 0, y1: 0 })

    return [bbox.x0, bbox.y0, bbox.x1, bbox.y1]
  }

  private createFallbackResult(filePath: string, type: string, pageIdx: number): ParseResult {
    const fallbackText = `[${type} content: ${path.basename(filePath)} - OCR service unavailable]`
    
    return {
      success: true,
      content: [{
        type: 'text',
        text: fallbackText,
        page_idx: pageIdx,
      }],
      extractedText: fallbackText,
      degraded: true,
      degradationPath: ['paddleocr-fallback-tesseract-unavailable'],
      format: 'ocr-fallback',
      metadata: {
        warning: 'Tesseract.js not installed, using placeholder text',
      },
    }
  }
}
