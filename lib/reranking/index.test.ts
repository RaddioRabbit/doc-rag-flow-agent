import test from "node:test"
import assert from "node:assert/strict"

import {
  enhanceContextWithGraph,
  computeLexicalMatchScore,
  type RankedChunk,
} from "./index"

function makeChunk(
  chunkIndex: number,
  score: number,
  text: string,
  headings: string[]
): RankedChunk {
  return {
    id: `doc_${chunkIndex}`,
    score,
    vectorScore: score,
    graphScore: 0,
    entityScore: 0,
    relationshipScore: 0,
    positionScore: 0,
    keywordScore: 0,
    metadata: {
      documentId: "doc",
      chunkIndex,
      text,
      headings,
      imageUrls: [],
    },
  }
}

test("enhanceContextWithGraph keeps late high-relevance appendix chunks when trimming context", async () => {
  const appendixAChunks = Array.from({ length: 10 }, (_, index) =>
    makeChunk(
      index,
      0.12,
      `附录A 常见立体绿化工程形式 第${index + 1}段，包含模块式、牵引式、铺贴式。`,
      ["附录A", "常见立体绿化工程形式"]
    )
  )
  const appendixCChunks = Array.from({ length: 4 }, (_, index) =>
    makeChunk(
      200 + index,
      0.95 - index * 0.01,
      `附录C 表C.1 立体绿化常用植物指引 第${index + 1}段，包含乔木、灌木、草本、藤本。`,
      ["附录C", "立体绿化常用植物指引"]
    )
  )

  const { contextText } = await enhanceContextWithGraph(
    [...appendixAChunks, ...appendixCChunks],
    {
      query: "立体绿化常用植物指引有哪些要求？",
      queryEmbedding: [0],
      relatedEntities: [],
      expandNeighbors: false,
      maxChunks: 4,
      maxContextTokens: 5000,
    }
  )

  assert.match(contextText, /附录C 表C\.1 立体绿化常用植物指引/)
  assert.doesNotMatch(contextText, /附录A 常见立体绿化工程形式/)
})

test("computeLexicalMatchScore favors plant-guide appendix over generic engineering forms", () => {
  const query = "立体绿化常用植物指引有哪些要求？"
  const appendixA = makeChunk(
    10,
    0.4,
    "附录A 常见立体绿化工程形式，包含牵引式、模块式、铺贴式。",
    ["附录A", "常见立体绿化工程形式"]
  )
  const appendixC = makeChunk(
    210,
    0.4,
    "附录C 表C.1 立体绿化常用植物指引，包含乔木、灌木、草本、藤本。",
    ["附录C", "立体绿化常用植物指引"]
  )

  assert.ok(
    computeLexicalMatchScore(query, appendixC.metadata) >
      computeLexicalMatchScore(query, appendixA.metadata)
  )
})

test("computeLexicalMatchScore strips definition phrasing and still favors the appendix title chunk", () => {
  const query = "立体绿化常用植物指引是什么？"
  const appendixA = makeChunk(
    10,
    0.4,
    "附录A 常见立体绿化工程形式，包含牵引式、模块式、铺贴式。",
    ["附录A", "常见立体绿化工程形式"]
  )
  const appendixC = makeChunk(
    210,
    0.4,
    "附录C 表C.1 立体绿化常用植物指引，包含乔木、灌木、草本、藤本。",
    ["附录C", "立体绿化常用植物指引"]
  )

  assert.ok(
    computeLexicalMatchScore(query, appendixC.metadata) >
      computeLexicalMatchScore(query, appendixA.metadata)
  )
})
