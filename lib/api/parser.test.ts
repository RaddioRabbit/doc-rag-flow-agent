import test from "node:test"
import assert from "node:assert/strict"

import { extractTableImageEntries } from "./parser"
import { injectResolvedTableImageReferences } from "./table-image-references"

test("injectResolvedTableImageReferences appends leftover continued table pages", () => {
  const markdown = [
    "### 附录C",
    "表C.1 立体绿化常用植物指引",
    "<table><tr><td>乔木</td></tr></table>",
  ].join("\n")

  const injected = injectResolvedTableImageReferences(
    markdown,
    [
      { url: "/api/extracted/doc-123/images/table-c1-page1.png", caption: "表C.1" },
      { url: "/api/extracted/doc-123/images/table-c1-page2.png", caption: "表C.1（续）" },
    ]
  )

  assert.match(injected, /table-c1-page1\.png" alt="表C\.1"/)
  assert.match(injected, /table-c1-page2\.png" alt="表C\.1（续）"/)
  assert.equal((injected.match(/<img /g) || []).length, 2)
})

test("injectResolvedTableImageReferences matches images by table reference instead of input order", () => {
  const markdown = [
    "表A.1 常见立体绿化工程形式",
    "<table><tr><td>A</td></tr></table>",
    "",
    "表B.1 常见植物类型及种植方式",
    "<table><tr><td>B</td></tr></table>",
  ].join("\n")

  const injected = injectResolvedTableImageReferences(markdown, [
    { url: "/api/extracted/doc-123/images/table-b1.png", caption: "表B.1" },
    { url: "/api/extracted/doc-123/images/table-a1.png", caption: "表A.1" },
  ])

  assert.match(
    injected,
    /表A\.1[\s\S]*?<img src="\/api\/extracted\/doc-123\/images\/table-a1\.png" alt="表A\.1">/
  )
  assert.match(
    injected,
    /表B\.1[\s\S]*?<img src="\/api\/extracted\/doc-123\/images\/table-b1\.png" alt="表B\.1">/
  )
})

test("extractTableImageEntries backfills continuation captions for unlabeled table pages", () => {
  const entries = extractTableImageEntries([
    {
      type: "table",
      img_path: "table-c1-page1.png",
      table_caption: ["表 C. 1 立体绿化常用植物指引"],
    },
    {
      type: "table",
      img_path: "table-c1-page2.png",
    },
  ])

  assert.deepEqual(entries, [
    {
      path: "table-c1-page1.png",
      caption: "表C.1",
    },
    {
      path: "table-c1-page2.png",
      caption: "表C.1（续）",
    },
  ])
})

test("extractTableImageEntries does not inherit a continuation caption across non-table content", () => {
  const entries = extractTableImageEntries([
    {
      type: "table",
      img_path: "table-a1-page1.png",
      table_caption: ["表A.1 常见立体绿化工程形式"],
    },
    {
      type: "table",
      img_path: "table-a1-page2.png",
    },
    {
      type: "text",
      text: "这里是两张表之间的正文说明",
    },
    {
      type: "table",
      img_path: "table-c1-page1.png",
    },
  ])

  assert.deepEqual(entries, [
    {
      path: "table-a1-page1.png",
      caption: "表A.1",
    },
    {
      path: "table-a1-page2.png",
      caption: "表A.1（续）",
    },
    {
      path: "table-c1-page1.png",
      caption: undefined,
    },
  ])
})

test("extractTableImageEntries ignores directory placeholders so later table images do not shift", () => {
  const entries = extractTableImageEntries([
    {
      type: "table",
      img_path: "images/table-a1.png",
      table_caption: ["表A.1 常见立体绿化工程形式"],
    },
    {
      type: "table",
      img_path: "images/",
    },
    {
      type: "table",
      img_path: "images/table-c1.png",
      table_caption: ["表C.1 绿化植物运用要点"],
    },
  ])

  assert.deepEqual(entries, [
    {
      path: "images/table-a1.png",
      caption: "表A.1",
    },
    {
      path: "images/table-c1.png",
      caption: "表C.1",
    },
  ])
})

test("extractTableImageEntries reads nested caption payloads from content_list_v2", () => {
  const entries = extractTableImageEntries([
    {
      type: "table",
      table_img_path: "images/table-c1.png",
      table_caption: [
        {
          blocks: [{ text: "表 C. 1 绿化植物运用要点" }],
        },
      ],
    },
  ])

  assert.deepEqual(entries, [
    {
      path: "images/table-c1.png",
      caption: "表C.1",
    },
  ])
})
