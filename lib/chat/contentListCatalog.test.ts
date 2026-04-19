import test from "node:test"
import assert from "node:assert/strict"

import { buildImageReferenceCatalog } from "./imageReferences"
import { supplementCatalogFromContentList } from "./contentListCatalog"

test("supplementCatalogFromContentList recovers continued table pages from nested content_list", async () => {
  const documentId = "doc-123"
  const storage = new Map<string, { name: string }[]>([
    [`${documentId}/parsed/`, [{ name: "nested" }, { name: "full.md" }]],
    [`${documentId}/parsed/nested/`, [{ name: "content_list_v2.json" }]],
  ])
  const payloads = new Map<string, Buffer>([
    [
      `${documentId}/parsed/nested/content_list_v2.json`,
      Buffer.from(
        JSON.stringify({
          content_list: [
            {
              type: "table",
              img_path: "images/table-c1-page1.png",
              table_caption: ["表 C. 1 立体绿化常用植物指引"],
            },
            {
              type: "table",
              img_path: "images/table-c1-page2.png",
            },
          ],
        }),
        "utf-8"
      ),
    ],
  ])

  const catalog = await supplementCatalogFromContentList(
    documentId,
    buildImageReferenceCatalog([]),
    {
      listFiles: async (prefix) => storage.get(prefix) ?? [],
      downloadFile: async (path) => {
        const payload = payloads.get(path)
        if (!payload) {
          const error = new Error(`Object not found: ${path}`) as Error & {
            statusCode?: string
          }
          error.statusCode = "404"
          throw error
        }
        return payload
      },
      getParsedFilePath: (id, fileName) => `${id}/parsed/${fileName}`,
      getPublicImageUrl: (id, imagePath) =>
        `https://example.com/${id}/${imagePath.replace(/^\/+/, "")}`,
      extractTableImageEntries: (data) => {
        const items = Array.isArray(
          (data as { content_list?: unknown[] }).content_list
        )
          ? (data as { content_list: unknown[] }).content_list
          : []

        let previousBase: string | undefined
        return items
          .filter(
            (item): item is { img_path: string; table_caption?: string[] } =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as { img_path?: unknown }).img_path === "string"
          )
          .map((item) => {
            const rawCaption = item.table_caption?.[0]?.replace(/\s+/g, "")
            const caption =
              rawCaption || (previousBase ? `${previousBase}（续）` : undefined)
            if (caption) {
              previousBase = caption.replace(/（续）$/, "")
            }
            return {
              path: item.img_path,
              caption,
            }
          })
      },
    }
  )

  assert.deepEqual(catalog.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/doc-123/images/table-c1-page1.png",
    "https://example.com/doc-123/images/table-c1-page2.png",
  ])
})

test("supplementCatalogFromContentList replaces stale same-group mappings with content_list mappings", async () => {
  const documentId = "doc-123"
  const storage = new Map<string, { name: string }[]>([
    [`${documentId}/parsed/`, [{ name: "content_list_v2.json" }]],
  ])
  const payloads = new Map<string, Buffer>([
    [
      `${documentId}/parsed/content_list_v2.json`,
      Buffer.from(
        JSON.stringify({
          content_list: [
            {
              type: "table",
              img_path: "images/table-c1-correct.png",
              table_caption: ["表C.1 绿化植物运用要点"],
            },
          ],
        }),
        "utf-8"
      ),
    ],
  ])

  const catalog = await supplementCatalogFromContentList(
    documentId,
    buildImageReferenceCatalog([
      {
        imageUrls: ["https://example.com/doc-123/images/table-c1-stale.png"],
        imageCaptions: ["表C.1"],
        headings: [],
        text: "",
      },
    ]),
    {
      listFiles: async (prefix) => storage.get(prefix) ?? [],
      downloadFile: async (path) => {
        const payload = payloads.get(path)
        if (!payload) {
          const error = new Error(`Object not found: ${path}`) as Error & {
            statusCode?: string
          }
          error.statusCode = "404"
          throw error
        }
        return payload
      },
      getParsedFilePath: (id, fileName) => `${id}/parsed/${fileName}`,
      getPublicImageUrl: (id, imagePath) =>
        `https://example.com/${id}/${imagePath.replace(/^\/+/, "")}`,
      extractTableImageEntries: (data) => {
        const items = Array.isArray(
          (data as { content_list?: unknown[] }).content_list
        )
          ? (data as { content_list: unknown[] }).content_list
          : []

        return items
          .filter(
            (item): item is { img_path: string; table_caption?: string[] } =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as { img_path?: unknown }).img_path === "string"
          )
          .map((item) => ({
            path: item.img_path,
            caption: item.table_caption?.[0]?.replace(/\s+/g, ""),
          }))
      },
    }
  )

  assert.deepEqual(catalog.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/doc-123/images/table-c1-correct.png",
  ])
})

test("supplementCatalogFromContentList removes a url from unrelated stale groups when content_list provides the authoritative table mapping", async () => {
  const documentId = "doc-123"
  const storage = new Map<string, { name: string }[]>([
    [`${documentId}/parsed/`, [{ name: "content_list_v2.json" }]],
  ])
  const payloads = new Map<string, Buffer>([
    [
      `${documentId}/parsed/content_list_v2.json`,
      Buffer.from(
        JSON.stringify({
          content_list: [
            {
              type: "table",
              img_path: "images/table-c1-correct.png",
              table_caption: ["表C.1 绿化植物运用要点"],
            },
          ],
        }),
        "utf-8"
      ),
    ],
  ])

  const catalog = await supplementCatalogFromContentList(
    documentId,
    buildImageReferenceCatalog([
      {
        imageUrls: ["https://example.com/doc-123/images/table-c1-correct.png"],
        imageCaptions: ["表D.1 川西林盘分类营建表"],
        headings: [],
        text: "",
      },
    ]),
    {
      listFiles: async (prefix) => storage.get(prefix) ?? [],
      downloadFile: async (path) => {
        const payload = payloads.get(path)
        if (!payload) {
          const error = new Error(`Object not found: ${path}`) as Error & {
            statusCode?: string
          }
          error.statusCode = "404"
          throw error
        }
        return payload
      },
      getParsedFilePath: (id, fileName) => `${id}/parsed/${fileName}`,
      getPublicImageUrl: (id, imagePath) =>
        `https://example.com/${id}/${imagePath.replace(/^\/+/, "")}`,
      extractTableImageEntries: (data) => {
        const items = Array.isArray(
          (data as { content_list?: unknown[] }).content_list
        )
          ? (data as { content_list: unknown[] }).content_list
          : []

        return items
          .filter(
            (item): item is { img_path: string; table_caption?: string[] } =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as { img_path?: unknown }).img_path === "string"
          )
          .map((item) => ({
            path: item.img_path,
            caption: item.table_caption?.[0]?.replace(/\s+/g, ""),
          }))
      },
    }
  )

  assert.deepEqual(catalog.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/doc-123/images/table-c1-correct.png",
  ])
  assert.equal(catalog.referenceGroupToUrls.get("表D.1"), undefined)
  assert.deepEqual(
    Array.from(
      catalog.urlToReferenceGroups.get(
        "https://example.com/doc-123/images/table-c1-correct.png"
      ) ?? []
    ),
    ["表C.1"]
  )
})
