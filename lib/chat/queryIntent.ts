const ENUMERATION_KEYWORDS = [
  "有哪些",
  "有什么",
  "全部",
  "列出",
  "所有",
  "一共",
  "几个",
  "多少条",
  "具体",
  "详细",
  "完整",
  "清单",
  "名单",
  "列表",
  "目录",
  "明细",
]

const TITLE_STYLE_KEYWORDS = [
  "指引",
  "指南",
  "名录",
  "名册",
  "清单",
  "名单",
  "列表",
  "目录",
  "一览",
  "附录",
  "表",
]

const DEFINITION_STYLE_PATTERNS = [
  "是什么",
  "是啥",
  "指什么",
  "内容是什么",
  "包括什么",
]

const APPENDIX_REFERENCE_PATTERN =
  /附录\s*[A-Za-z0-9]+(?:\s*[\.．-]\s*[A-Za-z0-9]+)*/i
const DOCUMENT_REFERENCE_PATTERN =
  /[图表]\s*[A-Za-z0-9]+(?:\s*[\.．-]\s*[A-Za-z0-9]+)*(?:\s*[（(]\s*续\s*[)）])?/i

export function shouldUseBroadRecall(question: string): boolean {
  if (!question.trim()) return false

  if (ENUMERATION_KEYWORDS.some((keyword) => question.includes(keyword))) {
    return true
  }

  if (
    TITLE_STYLE_KEYWORDS.some((keyword) => question.includes(keyword)) &&
    DEFINITION_STYLE_PATTERNS.some((pattern) => question.includes(pattern))
  ) {
    return true
  }

  return (
    APPENDIX_REFERENCE_PATTERN.test(question) ||
    DOCUMENT_REFERENCE_PATTERN.test(question)
  )
}
