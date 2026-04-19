import test from "node:test"
import assert from "node:assert/strict"

import {
  extractDocumentReferences,
  getDocumentReferenceBase,
} from "./document-references"

test("extractDocumentReferences tolerates whitespace around separators", () => {
  assert.deepEqual(extractDocumentReferences("表 C. 1（续）"), ["表C.1（续）"])
  assert.deepEqual(extractDocumentReferences("表 C . 1 （续）"), [
    "表C.1（续）",
  ])
  assert.deepEqual(extractDocumentReferences("图 4 . 0 . 1"), ["图4.0.1"])
})

test("getDocumentReferenceBase strips continuation suffix after normalization", () => {
  assert.equal(getDocumentReferenceBase("表 C . 1 （续）"), "表C.1")
})
