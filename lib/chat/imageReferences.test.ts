import test from "node:test"
import assert from "node:assert/strict"

import {
  buildImageReferenceCatalog,
  getRankedReferenceGroupUrls,
} from "./imageReferences"

test("buildImageReferenceCatalog groups continued table images by base reference", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/table-c1-page1.png"],
      imageCaptions: ["表C.1 立体绿化常用植物指引"],
      headings: ["附录C"],
      text: "",
    },
    {
      imageUrls: ["https://example.com/table-c1-page2.png"],
      imageCaptions: ["表C.1（续）"],
      headings: ["附录C"],
      text: "",
    },
  ])

  assert.deepEqual(
    catalog.referenceGroupToUrls.get("表C.1"),
    [
      "https://example.com/table-c1-page1.png",
      "https://example.com/table-c1-page2.png",
    ]
  )
})

test("buildImageReferenceCatalog groups continued table images with spaced references", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/table-c1-page1.png"],
      imageCaptions: ["表 C. 1 立体绿化常用植物指引"],
      headings: ["附录C"],
      text: "",
    },
    {
      imageUrls: ["https://example.com/table-c1-page2.png"],
      imageCaptions: ["表 C . 1 （续）"],
      headings: ["附录C"],
      text: "",
    },
  ])

  assert.deepEqual(
    catalog.referenceGroupToUrls.get("表C.1"),
    [
      "https://example.com/table-c1-page1.png",
      "https://example.com/table-c1-page2.png",
    ]
  )
})

test("buildImageReferenceCatalog ignores non-file image urls", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: [
        "https://example.com/parsed/images/",
        "https://example.com/table-c1-page1.png",
      ],
      imageCaptions: ["", "表C.1 立体绿化常用植物指引"],
      headings: ["附录C"],
      text: "",
    },
  ])

  assert.equal(catalog.imageMetaByUrl.has("https://example.com/parsed/images/"), false)
  assert.deepEqual(catalog.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/table-c1-page1.png",
  ])
})

test("buildImageReferenceCatalog does not group captioned image into unrelated references mentioned in nearby text", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/table-a1-continuation.png"],
      imageCaptions: ["表A.1（续）"],
      headings: ["附录A"],
      text: "表B.1 立体绿化类型与工程形式配置表见下图，表A.1（续）列出了常用植物。",
    },
  ])

  assert.deepEqual(
    Array.from(
      catalog.urlToReferenceGroups.get(
        "https://example.com/table-a1-continuation.png"
      ) ?? []
    ),
    ["表A.1"]
  )
  assert.deepEqual(catalog.referenceGroupToUrls.get("表B.1"), undefined)
})

test("buildImageReferenceCatalog falls back to chunk text references when caption is missing", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/table-b1.png"],
      imageCaptions: [""],
      headings: ["附录B"],
      text: "表B.1 立体绿化类型与工程形式配置表",
    },
  ])

  assert.deepEqual(catalog.referenceGroupToUrls.get("表B.1"), [
    "https://example.com/table-b1.png",
  ])
})

test("buildImageReferenceCatalog does not cross-group images that share chunk text", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: [
        "https://example.com/table-a1.png",
        "https://example.com/table-b1.png",
      ],
      imageCaptions: [
        "表A.1 常见立体绿化工程形式",
        "表B.1 立体绿化类型与工程形式配置表",
      ],
      headings: ["附录"],
      text: "表A.1 常见立体绿化工程形式。表B.1 立体绿化类型与工程形式配置表。",
    },
  ])

  assert.deepEqual(catalog.referenceGroupToUrls.get("表A.1"), [
    "https://example.com/table-a1.png",
  ])
  assert.deepEqual(catalog.referenceGroupToUrls.get("表B.1"), [
    "https://example.com/table-b1.png",
  ])
  assert.deepEqual(
    Array.from(
      catalog.urlToReferenceGroups.get("https://example.com/table-b1.png") ?? []
    ),
    ["表B.1"]
  )
})

test("buildImageReferenceCatalog can still recover a reference from chunk text when a single image has no caption", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/table-c1-page2.png"],
      imageCaptions: [""],
      headings: ["附录C"],
      text: "表C.1（续） 立体绿化常用植物（种及其品种）",
    },
  ])

  assert.deepEqual(catalog.referenceGroupToUrls.get("表C.1"), [
    "https://example.com/table-c1-page2.png",
  ])
})

test("getRankedReferenceGroupUrls prefers explicit caption matches over text-only fallback matches", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/table-c1-neighbor.png"],
      imageCaptions: [""],
      headings: ["附录C"],
      text: "表C.1 立体绿化常用植物指引",
    },
    {
      imageUrls: ["https://example.com/table-c1-target.png"],
      imageCaptions: ["表C.1"],
      headings: ["附录C"],
      text: "",
    },
  ])

  assert.deepEqual(
    getRankedReferenceGroupUrls(catalog, "表C.1", {
      preferredUrls: [
        "https://example.com/table-c1-neighbor.png",
        "https://example.com/table-c1-target.png",
      ],
    }),
    [
      "https://example.com/table-c1-target.png",
      "https://example.com/table-c1-neighbor.png",
    ]
  )
})

test("getRankedReferenceGroupUrls keeps catalog order ahead of retrieval preference when caption matches tie", () => {
  const catalog = buildImageReferenceCatalog([
    {
      imageUrls: ["https://example.com/table-c1-correct.png"],
      imageCaptions: ["表C.1"],
      headings: [],
      text: "",
    },
    {
      imageUrls: ["https://example.com/table-c1-stale.png"],
      imageCaptions: ["表C.1"],
      headings: [],
      text: "",
    },
  ])

  assert.deepEqual(
    getRankedReferenceGroupUrls(catalog, "表C.1", {
      preferredUrls: [
        "https://example.com/table-c1-stale.png",
        "https://example.com/table-c1-correct.png",
      ],
    }),
    [
      "https://example.com/table-c1-correct.png",
      "https://example.com/table-c1-stale.png",
    ]
  )
})
