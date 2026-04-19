import { client, isLLMOverloadError } from "./llm"
import { env } from "@/lib/env"

const TABLE_DESCRIPTION_PROMPT = `请详细描述这张工程规范表格图片的内容。要求包括：
1. 表格的整体结构和用途
2. 每一列的含义和数据类型
3. 每一行的关键数值、规范要求或标准
4. 任何特殊标注、单位、条件或限制
5. 如果表格涉及工程参数，请解释参数的工程意义

请用中文输出一段结构化的描述。`

const VISION_FALLBACK = "[图片内容因服务繁忙暂无法识别]"

export async function describeTableImage(base64Image: string, mimeType: string, customPrompt?: string): Promise<string> {
  try {
    const response = await client.chat.completions.create({
      model: env.LLM_MODEL,
      max_tokens: 4096,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: {
                url: `data:${mimeType};base64,${base64Image}`,
              },
            },
            {
              type: "text",
              text: customPrompt || TABLE_DESCRIPTION_PROMPT,
            },
          ],
        },
      ],
    })

    const text = response.choices[0]?.message?.content || ""
    return text.trim()
  } catch (err: unknown) {
    if (!isLLMOverloadError(err)) {
      console.error("[vision] describeTableImage failed:", err)
    } else {
      console.warn("[vision] describeTableImage degraded due to provider overload")
    }
    return VISION_FALLBACK
  }
}
