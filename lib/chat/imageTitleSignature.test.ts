import test from "node:test"
import assert from "node:assert/strict"

import sharp from "sharp"

import {
  getTableTitleSignatureFromBuffer,
  getTitleSignatureDistance,
} from "./imageTitleSignature"

async function createTitledTableBuffer(title: string): Promise<Buffer> {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200">
      <rect x="0" y="0" width="900" height="1200" fill="white" />
      <text x="450" y="90" font-size="42" text-anchor="middle" fill="black">
        ${title}
      </text>
      <rect x="0" y="120" width="900" height="4" fill="black" />
      <rect x="0" y="0" width="4" height="1200" fill="black" />
      <rect x="896" y="0" width="4" height="1200" fill="black" />
      <rect x="0" y="1196" width="900" height="4" fill="black" />
      <rect x="280" y="120" width="4" height="1080" fill="black" />
      <rect x="610" y="120" width="4" height="1080" fill="black" />
    </svg>
  `

  return sharp(Buffer.from(svg)).jpeg().toBuffer()
}

test("getTableTitleSignatureFromBuffer extracts stable non-empty signatures for titled tables", async () => {
  const c1 = await createTitledTableBuffer("TABLE C.1")
  const c1Continued = await createTitledTableBuffer("TABLE C.1 (CONT.)")
  const a1 = await createTitledTableBuffer("TABLE A.1")

  const c1Signature = await getTableTitleSignatureFromBuffer(c1)
  const c1ContinuedSignature =
    await getTableTitleSignatureFromBuffer(c1Continued)
  const a1Signature = await getTableTitleSignatureFromBuffer(a1)

  const relatedDistance = getTitleSignatureDistance(
    c1Signature,
    c1ContinuedSignature
  )
  const unrelatedDistance = getTitleSignatureDistance(c1Signature, a1Signature)

  assert.notEqual(relatedDistance, null)
  assert.notEqual(unrelatedDistance, null)
  assert.ok((c1Signature?.length ?? 0) > 0)
  assert.notEqual(c1Signature, c1ContinuedSignature)
  assert.notEqual(c1Signature, a1Signature)
})

test("getTitleSignatureDistance rejects missing or shape-mismatched signatures", () => {
  assert.equal(getTitleSignatureDistance(null, "1010"), null)
  assert.equal(getTitleSignatureDistance("1010", "10"), null)
})
