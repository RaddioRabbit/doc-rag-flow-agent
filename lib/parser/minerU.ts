/**
 * MinerU Parser implementation
 * Port of RAG-Anything Python MineruParser with TypeScript adaptations
 */

import { IParser, ParseOptions, ParseResult, ContentItem, ParserError } from './base_parser'
import { createMinerUBatchUpload, getMinerUBatchStatus, uploadFileToMinerU } from '../../lib/api/mineru'
import { readFile, writeFile, mkdir, readdir, stat, rm } from 'fs/promises'
import path from 'path'
import AdmZip from 'adm-zip'
import {
  uploadFile,
  getParsedFilePath,
  getParsedImagePath,
  getStoragePath,
  getPublicUrl,
} from '../../lib/supabase/storage'

export interface MinerUConfig {
  batchPollInterval?: number
  maxPollAttempts?: number
  method?: 'auto' | 'txt' | 'ocr'
  backend?: 'pipeline' | 'hybrid-auto-engine' | 'vlm-http-client'
  timeout?: number
}

export class MinerUParser implements IParser {
  private config: Required<MinerUConfig>

  constructor(config: MinerUConfig = {}) {
    this.config = {
      batchPollInterval: config.batchPollInterval ?? 3000,
      maxPollAttempts: config.maxPollAttempts ?? 200,
      method: config.method ?? 'auto',
      backend: config.backend ?? 'pipeline',
      timeout: config.timeout ?? 120000,
    }
  }

  async parseDocument(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    const ext = path.extname(filePath).toLowerCase()

    // Dispatcher based on file extension
    if (ext === '.pdf') {
      return this.parsePdf(filePath, options)
    } else if (['.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif', '.gif', '.webp'].includes(ext)) {
      return this.parseImage(filePath, options)
    } else if (['.txt', '.md'].includes(ext)) {
      return this.parseText(filePath, options)
    } else {
      // Unknown format - try as PDF (last resort)
      console.warn(`[MinerUParser] Unknown extension ${ext}, attempting PDF parse`)
      return this.parsePdfAttempt(filePath, options)
    }
  }

  async parsePdf(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    return this.parsePdfInternal(filePath, false, options)
  }

  /**
   * Used for unknown format files - tries to parse them as PDF
   */
  async parsePdfAttempt(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    console.warn(`[MinerUParser::parsePdfAttempt] Attempting to parse ${path.extname(filePath)} as PDF as last resort`)
    const result = await this.parsePdfInternal(filePath, true, options)

    if (result.success) {
      result.degraded = true
      result.degradationPath = ['UnknownFormatAssumedPDF']
    }
    return result
  }

  private async parsePdfInternal(filePath: string, isAssumedPdf: boolean, options?: ParseOptions): Promise<ParseResult> {
    try {
      const buffer = await readFile(filePath)
      const docId = path.basename(filePath, path.extname(filePath))

      // Create upload task
      console.log(`[MinerUParser] Creating batch upload for: ${path.basename(filePath)}`)
      const uploadRes = await createMinerUBatchUpload(path.basename(filePath), docId)

      if (uploadRes.code !== 0 || !uploadRes.data?.batch_id) {
        throw new Error(uploadRes.msg || 'Failed to create MinerU upload')
      }

      const batchId = uploadRes.data.batch_id
      const uploadUrl = uploadRes.data.file_urls?.[0]

      if (!uploadUrl) {
        throw new Error('No upload URL from MinerU')
      }

      // Upload file
      await uploadFileToMinerU(uploadUrl, buffer)

      // Poll for processing
      console.log(`[MinerUParser] Uploaded successfully, polling batchId: ${batchId}`)
      const result = await this.pollMinerUWithTimeout(batchId, this.config.timeout)

      if (!result.success) {
        return result
      }

      // Download and process ZIP
      console.log(`[MinerUParser] Processing successful, downloading ZIP...`)
      if (!result.zipUrl) {
        return { success: false, error: 'MinerU finished without ZIP URL' }
      }
      return await this.downloadAndProcessZip(result.zipUrl, docId)

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      return {
        success: false,
        error: `[MinerUParser] PDF parsing failed: ${errorMessage}`,
        degradationPath: isAssumedPdf ? ['pdf-assumed-failed'] : ['pdf-failed'],
      }
    }
  }

  async parseImage(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    console.log(`[MinerUParser] MinerU does not natively support image parsing, skipping`)
    return {
      success: false,
      error: 'MinerUParser does not support image parsing (use PaddleOCR)',
      degradationPath: ['mineru-image-unsupported'],
    }
  }

  async parseText(filePath: string, options?: ParseOptions): Promise<ParseResult> {
    try {
      console.warn(`[MinerUParser] Text files should be handled by simpler parsers, but attempting as fallback`)
      const text = await readFile(filePath, 'utf-8')

      // Create a synthetic content item
      return {
        success: true,
        content: [{
          type: 'text',
          text: text,
          page_idx: 0,
        }],
        extractedText: text,
        degraded: true,
        degradationPath: ['text-file-fallback'],
      }
    } catch (error) {
      return {
        success: false,
        error: `Text read failed: ${error}`,
        degradationPath: ['text-read-failed'],
      }
    }
  }

  async checkInstallation(): Promise<boolean> {
    // In browser/TypeScript environment with remote API, we assume it's installed
    // In Node.js, we could check for mineru binary
    try {
      // Try to call health check endpoint if available
      return true
    } catch {
      return false
    }
  }

  private async pollMinerUWithTimeout(batchId: string, timeoutMs: number): Promise<{ success: boolean, state?: string, zipUrl?: string, error?: string }> {
    return new Promise(async (resolve, reject) => {
      const startTime = Date.now()
      const interval = this.config.batchPollInterval
      let attempts = 0

      const intervalId = setInterval(async () => {
        attempts++

        // Check timeout
        if (Date.now() - startTime > timeoutMs) {
          clearInterval(intervalId)
          resolve({ success: false, error: 'Polling timeout' })
          return
        }

        try {
          const status = await getMinerUBatchStatus(batchId)

          if (status.code !== 0) {
            clearInterval(intervalId)
            resolve({ success: false, error: status.msg || 'MinerU status error' })
            return
          }

          const result = this.pickBatchResult(status.data?.extract_result, batchId)
          const state = result?.state

          if (state === 'done') {
            clearInterval(intervalId)
            const zipUrl = result?.full_zip_url
            if (!zipUrl) {
              resolve({ success: false, error: 'MinerU finished without ZIP URL' })
            } else {
              resolve({ success: true, state: 'done', zipUrl })
            }
          } else if (state === 'failed') {
            clearInterval(intervalId)
            resolve({ success: false, error: result?.err_msg || 'MinerU processing failed' })
          }

          // Still processing...
        } catch (error) {
          // Silently continue polling on transient errors
          console.debug(`[MinerUParser] Poll error (attempt ${attempts}):`, error)
        }
      }, interval)
    })
  }

  private pickBatchResult(result: any, batchId: string): any {
    if (!result) return undefined
    if (!Array.isArray(result)) return result
    return result.find((item) => item.data_id === batchId) ?? result[0]
  }

  private async downloadAndProcessZip(zipUrl: string, docId: string): Promise<ParseResult> {
    const extractDir = `/tmp/mineru-${docId}`
    try {
      console.log(`[MinerUParser::downloadAndProcessZip] Downloading from ${zipUrl}`)
      const res = await fetch(zipUrl)
      if (!res.ok) {
        throw new Error(`Failed to download ZIP: ${res.status}`)
      }

      const arrayBuffer = await res.arrayBuffer()
      const buffer = Buffer.from(arrayBuffer)

      const zip = new AdmZip(buffer)

      await mkdir(extractDir, { recursive: true })
      zip.extractAllTo(extractDir, true)

      // Find full.md
      let mdPath = await this.findFile(extractDir, 'full.md')
      if (!mdPath) {
        mdPath = await this.findFileByExtension(extractDir, '.md')
      }

      if (!mdPath) {
        throw new Error('No markdown file found in ZIP')
      }

      const markdown = await readFile(mdPath, 'utf-8')
      const jsonPath = mdPath.replace(/\.md$/, '_content_list.json')

      let contentList: ContentItem[] = []
      try {
        const jsonData = await readFile(jsonPath, 'utf-8')
        contentList = JSON.parse(jsonData)
      } catch (e) {
        console.warn('[MinerUParser] No content_list.json found, will use text-only processing')
      }

      // Upload parsed artifacts to Supabase Storage
      await this.uploadParsedArtifacts(docId, extractDir, markdown, contentList)

      // Replace image paths in markdown with Supabase public URLs
      const markdownWithUrls = this.replaceImagePaths(docId, markdown)

      return {
        success: true,
        content: contentList,
        extractedText: markdownWithUrls,
        format: 'mineru',
      }
    } catch (error) {
      return {
        success: false,
        error: `ZIP processing failed: ${error}`,
      }
    } finally {
      // Cleanup local temp directory
      try {
        await rm(extractDir, { recursive: true, force: true })
        console.log(`[MinerUParser] Cleaned up temp dir: ${extractDir}`)
      } catch (err) {
        console.warn(`[MinerUParser] Failed to cleanup temp dir ${extractDir}:`, err)
      }
    }
  }

  private async uploadParsedArtifacts(docId: string, extractDir: string, markdown: string, contentList: ContentItem[]) {
    // Upload full.md
    await uploadFile(getParsedFilePath(docId, 'full.md'), Buffer.from(markdown, 'utf-8'), 'text/markdown')

    // Upload content_list.json if exists
    const jsonPath = path.join(extractDir, 'content_list.json')
    if (await this.pathExists(jsonPath)) {
      const jsonBuffer = await readFile(jsonPath)
      await uploadFile(getParsedFilePath(docId, 'content_list.json'), jsonBuffer, 'application/json')
    }

    // Upload images
    const imagesDir = path.join(extractDir, 'images')
    if (await this.pathExists(imagesDir)) {
      const files = await readdir(imagesDir)
      for (const f of files) {
        const src = path.join(imagesDir, f)
        const s = await stat(src)
        if (s.isFile()) {
          const buffer = await readFile(src)
          const ext = path.extname(f).toLowerCase()
          let contentType: string | undefined
          if (ext === '.png') contentType = 'image/png'
          else if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg'
          else if (ext === '.gif') contentType = 'image/gif'
          else if (ext === '.webp') contentType = 'image/webp'
          await uploadFile(getParsedImagePath(docId, f), buffer, contentType)
        }
      }
    }
  }

  private replaceImagePaths(docId: string, markdown: string): string {
    return markdown
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, src) => {
        if (src.startsWith('http')) return match
        const clean = src.replace(/^\.\/images\//, '').replace(/^images\//, '')
        try {
          const url = getPublicUrl(getParsedImagePath(docId, clean))
          return `![${alt}](${url})`
        } catch {
          return match
        }
      })
      .replace(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi, (match, src) => {
        if (src.startsWith('http')) return match
        const clean = src.replace(/^\.\/images\//, '').replace(/^images\//, '')
        try {
          const url = getPublicUrl(getParsedImagePath(docId, clean))
          return match.replace(src, url)
        } catch {
          return match
        }
      })
  }

  private async findFile(dir: string, name: string): Promise<string | null> {
    try {
      const files = await this.walkDir(dir)
      return files.find(f => path.basename(f).toLowerCase() === name.toLowerCase()) || null
    } catch {
      return null
    }
  }

  private async findFileByExtension(dir: string, ext: string): Promise<string | null> {
    try {
      const files = await this.walkDir(dir)
      return files.find(f => path.extname(f).toLowerCase() === ext.toLowerCase()) || null
    } catch {
      return null
    }
  }

  private async walkDir(dir: string): Promise<string[]> {
    const { readdir, stat } = require('fs/promises')
    const results: string[] = []

    async function walk(currentPath: string) {
      const entries = await readdir(currentPath)
      for (const entry of entries) {
        const fullPath = path.join(currentPath, entry)
        const stats = await stat(fullPath)

        if (stats.isDirectory()) {
          await walk(fullPath)
        } else {
          results.push(fullPath)
        }
      }
    }

    await walk(dir)
    return results
  }

  private async pathExists(p: string): Promise<boolean> {
    try {
      await stat(p)
      return true
    } catch {
      return false
    }
  }
}
