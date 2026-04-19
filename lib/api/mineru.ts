import { env } from "@/lib/env"

export interface MinerUBatchUploadResponse {
  code: number
  msg: string
  data: {
    batch_id: string
    file_urls: string[]
  }
}

export interface MinerUBatchStatus {
  code: number
  msg: string
  data: {
    batch_id: string
    extract_result?:
      | {
          file_name?: string
          data_id?: string
          state: "waiting-file" | "pending" | "running" | "converting" | "done" | "failed"
          full_zip_url?: string
          err_msg?: string
        }
      | Array<{
          file_name?: string
          data_id?: string
          state: "waiting-file" | "pending" | "running" | "converting" | "done" | "failed"
          full_zip_url?: string
          err_msg?: string
        }>
  }
}

export async function createMinerUBatchUpload(
  fileName: string,
  dataId?: string
): Promise<MinerUBatchUploadResponse> {
  const res = await fetch(`${env.MINERU_API_URL}/file-urls/batch`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.MINERU_API_TOKEN}`,
    },
    body: JSON.stringify({
      files: [{ name: fileName, data_id: dataId }],
      model_version: "vlm",
    }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`MinerU create upload URL failed: ${res.status} ${text}`)
  }
  return res.json() as Promise<MinerUBatchUploadResponse>
}

export async function uploadFileToMinerU(
  uploadUrl: string,
  file: Buffer | Uint8Array
): Promise<void> {
  const maxRetries = 3
  let lastError: Error | undefined

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (attempt > 0) {
      const delay = Math.min(1000 * 2 ** attempt, 8000)
      await new Promise((resolve) => setTimeout(resolve, delay))
    }

    try {
      const res = await fetch(uploadUrl, {
        method: "PUT",
        body: file as BodyInit,
      })
      if (!res.ok) {
        const text = await res.text().catch(() => "")
        throw new Error(`MinerU file upload failed: ${res.status} ${text}`)
      }
      return
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
      const isRetryable =
        lastError.message.includes("ECONNRESET") ||
        lastError.message.includes("ETIMEDOUT") ||
        lastError.message.includes("ECONNREFUSED") ||
        lastError.message.includes("fetch failed")
      if (!isRetryable || attempt === maxRetries - 1) {
        throw lastError
      }
    }
  }
}

export async function getMinerUBatchStatus(batchId: string): Promise<MinerUBatchStatus> {
  const res = await fetch(`${env.MINERU_API_URL}/extract-results/batch/${batchId}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${env.MINERU_API_TOKEN}`,
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`MinerU get batch status failed: ${res.status} ${text}`)
  }
  return res.json() as Promise<MinerUBatchStatus>
}
