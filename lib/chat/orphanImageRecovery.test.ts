import test from "node:test"
import assert from "node:assert/strict"

import { buildImageReferenceCatalog } from "./imageReferences"
import { supplementCatalogWithOrphanContinuationImages } from "./orphanImageRecovery"

test("supplementCatalogWithOrphanContinuationImages attaches orphan continuation image to the referenced table group", async () => {
  const documentId = "doc-123"
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/doc-123/table-c1-page1.jpg"],
      imageCaptions: ["表C.1 立体绿化常用植物指引"],
      headings: ["附录C"],
      text: "",
    },
  ])

  const recovered = await supplementCatalogWithOrphanContinuationImages(
    documentId,
    catalog,
    ["https://example.com/doc-123/table-c1-page1.jpg"],
    {
      listFiles: async () => [
        { name: "table-c1-page1.jpg" },
        { name: "table-c1-page2.jpg" },
      ],
      downloadFile: async (path: string) => {
        if (path.endsWith("table-c1-page1.jpg")) {
          return Buffer.from("page1")
        }
        if (path.endsWith("table-c1-page2.jpg")) {
          return Buffer.from("page2")
        }
        throw new Error(`unexpected path: ${path}`)
      },
      getParsedImagePath: (id, imageName) => `${id}/parsed/images/${imageName}`,
      getPublicImageUrl: (_id, imageName) => `https://example.com/doc-123/${imageName}`,
      getImageSize: async (buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "page1") {
          return { width: 1297, height: 1500 }
        }
        if (key === "page2") {
          return { width: 1278, height: 314 }
        }
        return null
      },
      getImageLayoutSignature: async (buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "page1" || key === "page2") {
          return [0.28, 0.61]
        }
        return null
      },
    }
  )

  assert.deepEqual(recovered.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/doc-123/table-c1-page1.jpg",
    "https://example.com/doc-123/table-c1-page2.jpg",
  ])
  assert.deepEqual(
    Array.from(
      recovered.imageMetaByUrl
        .get("https://example.com/doc-123/table-c1-page2.jpg")
        ?.captions ?? []
    ),
    ["表C.1（续）"]
  )
})

test("supplementCatalogWithOrphanContinuationImages ignores orphan images with very different widths", async () => {
  const documentId = "doc-123"
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/doc-123/table-c1-page1.jpg"],
      imageCaptions: ["表C.1 立体绿化常用植物指引"],
      headings: ["附录C"],
      text: "",
    },
  ])

  const recovered = await supplementCatalogWithOrphanContinuationImages(
    documentId,
    catalog,
    ["https://example.com/doc-123/table-c1-page1.jpg"],
    {
      listFiles: async () => [
        { name: "table-c1-page1.jpg" },
        { name: "table-other.jpg" },
      ],
      downloadFile: async (path: string) => {
        if (path.endsWith("table-c1-page1.jpg")) {
          return Buffer.from("page1")
        }
        if (path.endsWith("table-other.jpg")) {
          return Buffer.from("other")
        }
        throw new Error(`unexpected path: ${path}`)
      },
      getParsedImagePath: (id, imageName) => `${id}/parsed/images/${imageName}`,
      getPublicImageUrl: (_id, imageName) => `https://example.com/doc-123/${imageName}`,
      getImageSize: async (buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "page1") {
          return { width: 1297, height: 1500 }
        }
        if (key === "other") {
          return { width: 900, height: 1500 }
        }
        return null
      },
      getImageLayoutSignature: async (buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "page1") {
          return [0.28, 0.61]
        }
        if (key === "other") {
          return [0.41]
        }
        return null
      },
    }
  )

  assert.deepEqual(recovered.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/doc-123/table-c1-page1.jpg",
  ])
  assert.equal(
    recovered.imageMetaByUrl.has("https://example.com/doc-123/table-other.jpg"),
    false
  )
})

test("supplementCatalogWithOrphanContinuationImages ignores width-matched orphan images with different table layouts", async () => {
  const documentId = "doc-123"
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/doc-123/table-b1-page1.jpg"],
      imageCaptions: ["表B.1 立体绿化类型与工程形式配置表"],
      headings: ["附录B"],
      text: "",
    },
  ])

  const recovered = await supplementCatalogWithOrphanContinuationImages(
    documentId,
    catalog,
    ["https://example.com/doc-123/table-b1-page1.jpg"],
    {
      listFiles: async () => [
        { name: "table-b1-page1.jpg" },
        { name: "table-c1-page2.jpg" },
      ],
      downloadFile: async (path) => {
        if (path.endsWith("table-b1-page1.jpg")) {
          return Buffer.from("b1")
        }
        if (path.endsWith("table-c1-page2.jpg")) {
          return Buffer.from("c1")
        }
        throw new Error(`unexpected path: ${path}`)
      },
      getParsedImagePath: (id, imageName) => `${id}/parsed/images/${imageName}`,
      getPublicImageUrl: (_id, imageName) => `https://example.com/doc-123/${imageName}`,
      getImageSize: async (buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "b1") {
          return { width: 1297, height: 1200 }
        }
        if (key === "c1") {
          return { width: 1278, height: 314 }
        }
        return null
      },
      getImageLayoutSignature: async (buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "b1") {
          return [0.41]
        }
        if (key === "c1") {
          return [0.28, 0.61]
        }
        return null
      },
    }
  )

  assert.deepEqual(recovered.referenceGroupToUrls.get("表B.1"), [
    "https://example.com/doc-123/table-b1-page1.jpg",
  ])
  assert.equal(
    recovered.imageMetaByUrl.has("https://example.com/doc-123/table-c1-page2.jpg"),
    false
  )
})

test("supplementCatalogWithOrphanContinuationImages does not recover orphan images when layout signatures are missing", async () => {
  const documentId = "doc-123"
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/doc-123/table-a1-page1.jpg"],
      imageCaptions: ["表A.1 常见立体绿化工程形式"],
      headings: ["附录A"],
      text: "",
    },
  ])

  const recovered = await supplementCatalogWithOrphanContinuationImages(
    documentId,
    catalog,
    ["https://example.com/doc-123/table-a1-page1.jpg"],
    {
      listFiles: async () => [
        { name: "table-a1-page1.jpg" },
        { name: "table-c1-page2.jpg" },
      ],
      downloadFile: async (path) => {
        if (path.endsWith("table-a1-page1.jpg")) {
          return Buffer.from("a1")
        }
        if (path.endsWith("table-c1-page2.jpg")) {
          return Buffer.from("c1")
        }
        throw new Error(`unexpected path: ${path}`)
      },
      getParsedImagePath: (id, imageName) => `${id}/parsed/images/${imageName}`,
      getPublicImageUrl: (_id, imageName) => `https://example.com/doc-123/${imageName}`,
      getImageSize: async (buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "a1") {
          return { width: 1297, height: 1500 }
        }
        if (key === "c1") {
          return { width: 1278, height: 314 }
        }
        return null
      },
      getImageLayoutSignature: async () => [],
    }
  )

  assert.deepEqual(recovered.referenceGroupToUrls.get("表A.1"), [
    "https://example.com/doc-123/table-a1-page1.jpg",
  ])
  assert.equal(
    recovered.imageMetaByUrl.has("https://example.com/doc-123/table-c1-page2.jpg"),
    false
  )
})

test("supplementCatalogWithOrphanContinuationImages only attaches an orphan to its unique best-matching table group", async () => {
  const documentId = "doc-123"
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/doc-123/table-a1-page1.jpg"],
      imageCaptions: ["表A.1 常见立体绿化工程形式"],
      headings: ["附录A"],
      text: "",
    },
    {
      imageUrls: ["https://example.com/doc-123/table-c1-page1.jpg"],
      imageCaptions: ["表C.1 立体绿化常用植物指引"],
      headings: ["附录C"],
      text: "",
    },
  ])

  const recovered = await supplementCatalogWithOrphanContinuationImages(
    documentId,
    catalog,
    ["https://example.com/doc-123/table-a1-page1.jpg"],
    {
      listFiles: async () => [
        { name: "table-a1-page1.jpg" },
        { name: "table-c1-page1.jpg" },
        { name: "table-c1-page2.jpg" },
      ],
      downloadFile: async (path: string) => {
        if (path.endsWith("table-a1-page1.jpg")) {
          return Buffer.from("a1")
        }
        if (path.endsWith("table-c1-page1.jpg")) {
          return Buffer.from("c1")
        }
        if (path.endsWith("table-c1-page2.jpg")) {
          return Buffer.from("c1-continued")
        }
        throw new Error(`unexpected path: ${path}`)
      },
      getParsedImagePath: (id: string, imageName: string) =>
        `${id}/parsed/images/${imageName}`,
      getPublicImageUrl: (_id: string, imageName: string) =>
        `https://example.com/doc-123/${imageName}`,
      getImageSize: async () => ({ width: 1297, height: 1500 }),
      getImageLayoutSignature: async () => [0.28, 0.61],
      getImageTitleSignature: async (buffer: Buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "a1") return "0000111100001111"
        if (key === "c1") return "1111000011110000"
        if (key === "c1-continued") return "1111000011110001"
        return null
      },
    } as any
  )

  assert.deepEqual(recovered.referenceGroupToUrls.get("表A.1"), [
    "https://example.com/doc-123/table-a1-page1.jpg",
  ])
  assert.equal(
    recovered.imageMetaByUrl.has(
      "https://example.com/doc-123/table-c1-page2.jpg"
    ),
    false
  )
})

test("supplementCatalogWithOrphanContinuationImages keeps a uniquely layout-matched continuation even when title signatures differ a lot", async () => {
  const documentId = "doc-123"
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/doc-123/table-b1-page1.jpg"],
      imageCaptions: ["表B.1 立体绿化类型与工程形式配置表"],
      headings: ["附录B"],
      text: "",
    },
    {
      imageUrls: ["https://example.com/doc-123/table-c1-page1.jpg"],
      imageCaptions: ["表C.1 立体绿化常用植物指引"],
      headings: ["附录C"],
      text: "",
    },
  ])

  const recovered = await supplementCatalogWithOrphanContinuationImages(
    documentId,
    catalog,
    ["https://example.com/doc-123/table-c1-page1.jpg"],
    {
      listFiles: async () => [
        { name: "table-b1-page1.jpg" },
        { name: "table-c1-page1.jpg" },
        { name: "table-c1-page2.jpg" },
      ],
      downloadFile: async (path: string) => {
        if (path.endsWith("table-b1-page1.jpg")) return Buffer.from("b1")
        if (path.endsWith("table-c1-page1.jpg")) return Buffer.from("c1")
        if (path.endsWith("table-c1-page2.jpg")) {
          return Buffer.from("c1-continued")
        }
        throw new Error(`unexpected path: ${path}`)
      },
      getParsedImagePath: (id: string, imageName: string) =>
        `${id}/parsed/images/${imageName}`,
      getPublicImageUrl: (_id: string, imageName: string) =>
        `https://example.com/doc-123/${imageName}`,
      getImageSize: async () => ({ width: 1297, height: 1500 }),
      getImageLayoutSignature: async (buffer: Buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "b1") return [0.2578]
        return [0.2187]
      },
      getImageTitleSignature: async (buffer: Buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "b1") return "1111000011110000"
        if (key === "c1") return "0000111100001111"
        if (key === "c1-continued") return "1010101010101010"
        return null
      },
    }
  )

  assert.deepEqual(recovered.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/doc-123/table-c1-page1.jpg",
    "https://example.com/doc-123/table-c1-page2.jpg",
  ])
})

test("supplementCatalogWithOrphanContinuationImages skips ambiguous orphan images when width and layout match multiple groups without strong title evidence", async () => {
  const documentId = "doc-123"
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/doc-123/table-a1-page1.jpg"],
      imageCaptions: ["表A.1 常见立体绿化工程形式"],
      headings: ["附录A"],
      text: "",
    },
    {
      imageUrls: ["https://example.com/doc-123/table-b1-page1.jpg"],
      imageCaptions: ["表B.1 立体绿化类型与工程形式配置表"],
      headings: ["附录B"],
      text: "",
    },
  ])

  const recovered = await supplementCatalogWithOrphanContinuationImages(
    documentId,
    catalog,
    ["https://example.com/doc-123/table-a1-page1.jpg"],
    {
      listFiles: async () => [
        { name: "table-a1-page1.jpg" },
        { name: "table-b1-page1.jpg" },
        { name: "table-x-page2.jpg" },
      ],
      downloadFile: async (path: string) => {
        if (path.endsWith("table-a1-page1.jpg")) return Buffer.from("a1")
        if (path.endsWith("table-b1-page1.jpg")) return Buffer.from("b1")
        if (path.endsWith("table-x-page2.jpg")) return Buffer.from("x2")
        throw new Error(`unexpected path: ${path}`)
      },
      getParsedImagePath: (id: string, imageName: string) =>
        `${id}/parsed/images/${imageName}`,
      getPublicImageUrl: (_id: string, imageName: string) =>
        `https://example.com/doc-123/${imageName}`,
      getImageSize: async () => ({ width: 1297, height: 1500 }),
      getImageLayoutSignature: async () => [0.2578],
      getImageTitleSignature: async (buffer: Buffer) => {
        const key = buffer.toString("utf-8")
        if (key === "a1") return "0000111100001111"
        if (key === "b1") return "1111000011110000"
        if (key === "x2") return "0101010101010101"
        return null
      },
    }
  )

  assert.deepEqual(recovered.referenceGroupToUrls.get("表A.1"), [
    "https://example.com/doc-123/table-a1-page1.jpg",
  ])
  assert.deepEqual(recovered.referenceGroupToUrls.get("表B.1"), [
    "https://example.com/doc-123/table-b1-page1.jpg",
  ])
  assert.equal(
    recovered.imageMetaByUrl.has("https://example.com/doc-123/table-x-page2.jpg"),
    false
  )
})
