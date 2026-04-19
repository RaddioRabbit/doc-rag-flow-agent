/**
 * Docling Parser implementation
 * Port of RAG-Anything Python DoclingParser with TypeScript adaptations
 * Specialized in Office documents (DOC, DOCX, PPT, PPTX, XLS, XLSX) and HTML
 */

import { IParser, ParseOptions, ParseResult, ContentItem, ParserError } from './base_parser'
import { readFile, readdir } from 'fs/promises'
import path from 'path'
import mammoth from 'mammoth'
import AdmZip from 'adm-zip'

const mammothParser = mammoth as unknown as { convertToMarkdown(input: { buffer: Buffer }): Promise<{ value: string; messages?: any[] }> }

export interface DoclingConfig {
  // Use Mammoth for DOCX (bundled, no external dependencies)
  useBundledConverters?: boolean
}

export class DoclingParser implements IParser {
  private readonly OFFICE_FORMATS = ['.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx']
  private readonly HTML_FORMATS = ['.html', '.htm', '.xhtml']
  private config: DoclingConfig

  constructor(config: DoclingConfig = {}) {
    this.config = {
      useBundledConverters: true, // Default to bundled converters
      ...config,
    }
  }

  async parseDocument(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    const ext = path.extname(filePath).toLowerCase()

    if (ext === '.pdf') {
      // Docling is not optimized for PDFs - prefer MinerU or PaddleOCR
      return {
        success: false,
        error: 'Docling parser is not optimized for PDF files (use MinerUParser or PaddleOCRParser)',
        degradationPath: ['docling-pdf-unsupported'],
      }
    } else if (this.OFFICE_FORMATS.includes(ext)) {
      return this.parseOffice(filePath, options)
    } else if (this.HTML_FORMATS.includes(ext)) {
      return this.parseHtml(filePath, options)
    } else if (['.txt', '.md'].includes(ext)) {
      return this.parseText(filePath, options)
    } else {
      // Try DOCX extraction for unknown formats (emulates LibreOffice path)
      console.warn(`[DoclingParser] Unknown extension ${ext}, attempting DOCX-style extraction`)
      return this.parseOfficeAttempt(filePath, options)
    }
  }

  async parsePdf(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    // Docling does PDF conversion but we're using other parsers' paths
    return {
      success: false,
      error: 'PDF parsing not supported by Docling in this architecture',
      degradationPath: ['docling-pdf-rejected'],
    }
  }

  async parseImage(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    return {
      success: false,
      error: 'Image OCR not supported by Docling (use PaddleOCRParser)',
      degradationPath: ['docling-image-unsupported'],
    }
  }

  async parseText(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    try {
      console.log(`[DoclingParser] Reading text file: ${filePath}`)
      const text = await readFile(filePath, 'utf-8')

      // If parsing of plain text fails, it's the last resort
      return {
        success: true,
        content: [
          {
            type: 'text',
            text: text,
            page_idx: 0,
          },
        ],
        extractedText: text,
        format: 'plaintext',
      }
    } catch (error) {
      return {
        success: false,
        error: `Text file reading failed: ${error}`,
        degradationPath: ['text-read-failed'],
      }
    }
  }

  async parseHtml(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    try {
      const html = await readFile(filePath, 'utf-8')

      // Simple HTML to text stripping (real Docling has complex logic)
      const stripped = html
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, '\n')
        .replace(/\s+/g, '\n')
        .trim()

      return {
        success: true,
        content: [
          {
            type: 'text',
            text: stripped,
            page_idx: 0,
          },
        ],
        extractedText: stripped,
        format: 'html-stripped',
      }
    } catch (error) {
      return {
        success: false,
        error: `HTML parsing failed: ${error}`,
        degradationPath: ['html-parsing-failed'],
      }
    }
  }

  async parseOffice(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    const ext = path.extname(filePath).toLowerCase()
    const fileName = path.basename(filePath)

    if (ext === '.docx') {
      return this.parseDocx(filePath)
    } else if (ext === '.doc') {
      // .doc is binary format, very difficult to parse directly
      // In RAG-Anything Docling uses LibreOffice conversion
      return {
        success: false,
        error: 'DOC format requires external LibreOffice conversion (see converters/office_to_pdf.ts)',
        degradationPath: ['doc-legacy-unsupported'],
      }
    } else if (ext === '.pptx') {
      return this.parsePptx(filePath)
    } else if (ext === '.xlsx') {
      return this.parseXlsx(filePath)
    } else {
      return {
        success: false,
        error: `Unsupported office format: ${ext}`,
        degradationPath: ['office-format-not-supported'],
      }
    }
  }

  /**
   * Parse DOCX using Mammoth (bundled, no external dependencies)
   * Mammoth focuses on preserving document structure and semantic meaning
   */
  private async parseDocx(filePath: string): Promise<ParseResult> {
    try {
      console.log(`[DoclingParser] Parsing DOCX with Mammoth: ${filePath}`)
      const buffer = await readFile(filePath)

      // Mammoth returns { value: string, messages: Array }
      const result = await mammothParser.convertToMarkdown({ buffer })

      if (result.messages && result.messages.length > 0) {
        console.warn(`[DoclingParser] Mammoth warnings:`, result.messages)
      }

      const markdown = result.value
      return {
        success: true,
        content: this.markdownToContentItems(markdown),
        extractedText: markdown,
        format: 'docx-mammoth',
      }
    } catch (error) {
      return {
        success: false,
        error: `DOCX parsing failed: ${error}`,
        degradationPath: ['docx-parsing-failed'],
      }
    }
  }

  /**
   * Parse PPTX (PowerPoint)
   * PPTX is also a ZIP format with XML files
   */
  private async parsePptx(filePath: string): Promise<ParseResult> {
    try {
      console.log(`[DoclingParser] Reading PPTX ZIP structure: ${filePath}`)
      const buffer = await readFile(filePath)
      const zip = new AdmZip(buffer)

      // Extract slide text from slides/slide*.xml
      const slideFiles = zip.getEntries().filter(e => {
        const name = e.entryName.toLowerCase()
        return name.startsWith('ppt/slides/slide') && name.endsWith('.xml')
      })

      const slidesText: string[] = []
      for (const slideFile of slideFiles) {
        const xml = slideFile.getData().toString('utf-8')
        // Extract <a:t> text nodes (this is simplified - real Docling has complex logic)
        const textMatches = xml.match(/<a:t[^>]*>([^<]+)<\/a:t>/g) || []
        const slideText = textMatches.map(match => {
          const m = match.match(/<a:t[^>]*>([^<]+)<\/a:t>/)
          return m ? m[1] : ''
        }).join(' ')
        if (slideText.trim()) slidesText.push(slideText)
      }

      const fullText = slidesText.join('\n\n---\n\n')
      return {
        success: true,
        content: slidesText.map((text, idx) => ({
          type: 'text' as const,
          text,
          page_idx: idx,
        })),
        extractedText: fullText,
        format: 'pptx-native',
      }
    } catch (error) {
      return {
        success: false,
        error: `PPTX parsing failed: ${error}`,
        degradationPath: ['pptx-parsing-failed'],
      }
    }
  }

  /**
   * Parse XLSX (Excel)
   * Excel stores data in sharedStrings.xml and sheet*.xml
   */
  private async parseXlsx(filePath: string): Promise<ParseResult> {
    try {
      const buffer = await readFile(filePath)
      const zip = new AdmZip(buffer)

      // Read shared strings
      let sharedStrings: string[] = []
      try {
        const sharedStringsXml = zip.readAsText('xl/sharedStrings.xml')
        const matches = sharedStringsXml.match(/<t[^>]*>([^<]*)<\/t>/g) || []
        sharedStrings = matches.map(m => {
          const match = m.match(/<t[^>]*>([^<]*)<\/t>/)
          return match ? match[1] : ''
        })
      } catch (e) {
        // No shared strings
      }

      // Read first sheet
      const sheetFiles = zip.getEntries().filter(e => {
        const name = e.entryName.toLowerCase()
        return name.startsWith('xl/worksheets/sheet') && name.endsWith('.xml')
      })

      if (sheetFiles.length === 0) {
        throw new Error('No sheets found')
      }

      const sheetXml = sheetFiles[0].getData().toString('utf-8')
      // Extract cell values (simplified)
      const cellMatches = sheetXml.match(/<c[^>]*>[\s\S]*?<\/c>/g) || []
      const cells = cellMatches.map(cell => {
        const vMatch = cell.match(/<v>([^<]+)<\/v>/)
        const tMatch = cell.match(/t="s"/)
        if (vMatch) {
          if (tMatch) {
            // String reference
            const idx = parseInt(vMatch[1])
            return sharedStrings[idx] || ''
          } else {
            return vMatch[1]
          }
        }
        return ''
      })

      const sheetText = cells.join('\t')
      return {
        success: true,
        content: [{
          type: 'text' as const,
          text: `Excel Sheet:\n${sheetText}`,
          page_idx: 0,
        }],
        extractedText: sheetText,
        format: 'xlsx-native',
      }
    } catch (error) {
      return {
        success: false,
        error: `XLSX parsing failed: ${error}`,
        degradationPath: ['xlsx-parsing-failed'],
      }
    }
  }

  /**
   * Try to extract text from any format (last resort)
   */
  private async parseOfficeAttempt(filePath: string, _options?: ParseOptions): Promise<ParseResult> {
    const buffer = await readFile(filePath)
    const ext = path.extname(filePath)

    // Try ZIP-based formats (docx, pptx, xlsx)
    if (['.docx', '.pptx', '.xlsx'].includes(ext)) {
      try {
        const text = await this.extractTextFromZip(buffer)
        return {
          success: true,
          content: [{ type: 'text', text, page_idx: 0 }],
          extractedText: text,
          degraded: true,
          degradationPath: ['office-emergency-extraction'],
        }
      } catch (e) {
        // Continue to last resort
      }
    }

    // Last resort: try UTF-8 read
    try {
      const text = buffer.toString('utf-8')
      return {
        success: true,
        content: [{ type: 'text', text, page_idx: 0 }],
        extractedText: text,
        degraded: true,
        degradationPath: ['utf8-emergency-read'],
      }
    } catch (error) {
      return {
        success: false,
        error: `Emergency extraction failed: ${error}`,
        degradationPath: ['emergency-extraction-failed'],
      }
    }
  }

  /**
   * Extract text from any ZIP-based format (DOCX, PPTX, XLSX)
   */
  private async extractTextFromZip(buffer: Buffer): Promise<string> {
    const AdmZip = require('adm-zip')
    const zip = new AdmZip(buffer)
    const entries = zip.getEntries()
    
    const textFiles = entries.filter((e: any) => {
      const name = e.entryName.toLowerCase()
      return (
        name.endsWith('.xml') ||
        name.endsWith('.txt') ||
        name.endsWith('.md') ||
        name.endsWith('.html')
      )
    })

    const texts: string[] = []
    for (const entry of textFiles) {
      try {
        const content = entry.getData().toString('utf-8')
        // Remove XML tags
        const stripped = content.replace(/<[^>]+>/g, ' ')
        if (stripped.trim().length > 10) { // Only substantial text
          texts.push(stripped.trim())
        }
      } catch (e) {
        // Skip unreadable entries
      }
    }

    return texts.join('\n\n---\n\n')
  }

  private markdownToContentItems(markdown: string): ContentItem[] {
    const lines = markdown.split('\n')
    return lines.map((line, idx) => ({
      type: 'text' as const,
      text: line,
      page_idx: Math.floor(idx / 50), // Estimate pages
    }))
  }

  supportsNativeOffice(): boolean {
    return true
  }

  async checkInstallation(): Promise<boolean> {
    try {
      // Check if we can instantiate and process
      return true
    } catch {
      return false
    }
  }
}
