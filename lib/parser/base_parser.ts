/**
 * Base Parser Interfaces - Port of RAG-Anything Python parser.py to TypeScript
 * Defines contract for all parsers (MinerU, Docling, PaddleOCR, etc.)
 */

export interface ContentItem {
  type: 'text' | 'image' | 'table' | 'equation'
  text?: string
  img_path?: string
  table_img_path?: string
  equation_img_path?: string
  table_caption?: string
  table_footnote?: string
  table_body?: any[]
  image_caption?: string
  image_footnote?: string
  page_idx: number
  bbox?: number[]
}

export interface ParseOptions {
  timeout?: number
  maxRetries?: number
  method?: 'auto' | 'txt' | 'ocr'
  lang?: string
  outputDir?: string
  enableFormatConversion?: boolean
  enableOCRFallback?: boolean
  retryDelays?: number[]
  signal?: AbortSignal
  metadata?: Record<string, any>
}

export interface ParseResult {
  success: boolean
  content?: ContentItem[]
  error?: string
  metadata?: Record<string, any>
  extractedText?: string
  degraded?: boolean // 标记是否为降级结果
  degradationPath?: string[] // 降级路径记录
  format?: string // 实际使用的格式
}

export interface FormatInfo {
  ext: string
  mimeType: string
  category: 'pdf' | 'image' | 'office' | 'text' | 'unknown'
  size: number
}

export interface IParser {
  // 必需实现的方法
  parseDocument(filePath: string, options?: ParseOptions): Promise<ParseResult>
  parsePdf(filePath: string, options?: ParseOptions): Promise<ParseResult>
  parseImage(filePath: string, options?: ParseOptions): Promise<ParseResult>
  parseText(filePath: string, options?: ParseOptions): Promise<ParseResult>
  checkInstallation(): Promise<boolean>
  
  // 可选方法（某些parser不支持Office）
  parseOffice?(filePath: string, options?: ParseOptions): Promise<ParseResult>
  supportsNativeOffice?(): boolean
}

/**
 * Parser Registry - 类似RAG-Anything的get_parser()和register_parser()
 */
export class ParserRegistry {
  private static parsers = new Map<string, new () => IParser>()
  private static parserInstances = new Map<string, IParser>()

  /**
   * 注册自定义解析器
   */
  static register(name: string, parserClass: new () => IParser): void {
    const normalizedName = name.toLowerCase().trim()
    if (normalizedName === 'mineru' || normalizedName === 'docling' || normalizedName === 'paddleocr') {
      throw new Error(`Cannot override built-in parser: ${name}`)
    }
    this.parsers.set(normalizedName, parserClass)
    console.log(`[ParserRegistry] Registered custom parser: ${normalizedName}`)
  }

  /**
   * 取消注册
   */
  static unregister(name: string): void {
    const normalizedName = name.toLowerCase().trim()
    this.parsers.delete(normalizedName)
    this.parserInstances.delete(normalizedName)
  }

  /**
   * 列出所有可用解析器（含自定义）
   */
  static listParsers(): string[] {
    const builtIn = ['mineru', 'docling', 'paddleocr']
    const custom = Array.from(this.parsers.keys())
    return [...builtIn, ...custom]
  }

  /**
   * 获取解析器实例（单例模式）
   */
  static getParser(name: string): IParser {
    const normalizedName = name.toLowerCase().trim()

    // 内置解析器
    if (normalizedName === 'mineru') {
      if (!this.parserInstances.has('mineru')) {
        const { MinerUParser } = require('./minerU')
        this.parserInstances.set('mineru', new MinerUParser())
      }
      return this.parserInstances.get('mineru')!
    }

    if (normalizedName === 'docling') {
      if (!this.parserInstances.has('docling')) {
        const { DoclingParser } = require('./docling')
        this.parserInstances.set('docling', new DoclingParser())
      }
      return this.parserInstances.get('docling')!
    }

    if (normalizedName === 'paddleocr') {
      if (!this.parserInstances.has('paddleocr')) {
        const { PaddleOCRParser } = require('./paddleOCR')
        this.parserInstances.set('paddleocr', new PaddleOCRParser())
      }
      return this.parserInstances.get('paddleocr')!
    }

    // 自定义解析器
    const CustomParser = this.parsers.get(normalizedName)
    if (!CustomParser) {
      throw new Error(`Unknown parser: ${name}. Available: ${this.listParsers().join(', ')}`)
    }

    if (!this.parserInstances.has(normalizedName)) {
      this.parserInstances.set(normalizedName, new CustomParser())
    }
    return this.parserInstances.get(normalizedName)!
  }

  static clearCache(): void {
    this.parserInstances.clear()
  }
}

export class ParserError extends Error {
  constructor(message: string, public originalError?: Error) {
    super(message)
    this.name = 'ParserError'
  }
}

export class ParserNotInstalledError extends Error {
  constructor(parserName: string) {
    super(`Parser '${parserName}' is not properly installed`)
    this.name = 'ParserNotInstalledError'
  }
}

export class ParserAggregateError extends Error {
  constructor(message: string, public lastError?: Error) {
    super(message)
    this.name = 'ParserAggregateError'
  }
}
