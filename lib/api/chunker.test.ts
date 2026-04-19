import test from "node:test"
import assert from "node:assert/strict"

import { chunkMarkdown } from "./chunker"

test("chunkMarkdown preserves appendix table references for continued tables", () => {
  const chunks = chunkMarkdown(
    [
      "### 附录C",
      "表C.1 立体绿化常用植物指引",
      '<img src="/images/table-c1-page1.png">',
      "",
      "表C.1（续）",
      '<img src="/images/table-c1-page2.png">',
    ].join("\n")
  )

  assert.equal(chunks.length, 1)
  assert.deepEqual(chunks[0]?.imageCaptions, [
    "表C.1 立体绿化常用植物指引",
    "表C.1（续）",
  ])
})

test("chunkMarkdown reads continued table references from html img alt text", () => {
  const chunks = chunkMarkdown(
    [
      "### 附录C",
      '<img src="/images/table-c1-page1.png" alt="表C.1">',
      '<img src="/images/table-c1-page2.png" alt="表C.1（续）">',
    ].join("\n")
  )

  assert.equal(chunks.length, 1)
  assert.deepEqual(chunks[0]?.imageCaptions, ["表C.1", "表C.1（续）"])
})
