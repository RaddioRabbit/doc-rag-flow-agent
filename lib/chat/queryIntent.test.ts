import test from "node:test"
import assert from "node:assert/strict"

import { shouldUseBroadRecall } from "./queryIntent"

test("shouldUseBroadRecall treats appendix table list requests as enumeration-style retrieval", () => {
  assert.equal(shouldUseBroadRecall("附录C.1中的完整植物清单是什么？"), true)
  assert.equal(
    shouldUseBroadRecall("请列出附录C 表C.1 立体绿化常用植物指引的完整名单"),
    true
  )
  assert.equal(shouldUseBroadRecall("立体绿化常用植物指引是什么？"), true)
  assert.equal(shouldUseBroadRecall("屋顶绿化植物名录是什么？"), true)
})

test("shouldUseBroadRecall stays narrow for ordinary factual questions", () => {
  assert.equal(shouldUseBroadRecall("这个文档的发布日期是什么时候？"), false)
  assert.equal(shouldUseBroadRecall("这份标准的适用范围是什么？"), false)
})
