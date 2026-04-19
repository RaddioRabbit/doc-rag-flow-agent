import test from "node:test"
import assert from "node:assert/strict"

import sharp from "sharp"

import {
  dividerSignaturesMatch,
  getTableDividerSignatureFromBuffer,
} from "./imageLayoutSignature"

async function createTableImageBuffer(
  dividerRatios: number[]
): Promise<Buffer> {
  const width = 800
  const height = 600
  const stroke = 4
  const dividerRects = dividerRatios
    .map((ratio) => {
      const x = Math.round(width * ratio)
      return `<rect x="${x}" y="0" width="${stroke}" height="${height}" fill="black" />`
    })
    .join("")

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="0" y="0" width="${width}" height="${height}" fill="white" />
      <rect x="0" y="0" width="${stroke}" height="${height}" fill="black" />
      <rect x="${width - stroke}" y="0" width="${stroke}" height="${height}" fill="black" />
      <rect x="0" y="0" width="${width}" height="${stroke}" fill="black" />
      <rect x="0" y="${height - stroke}" width="${width}" height="${stroke}" fill="black" />
      ${dividerRects}
    </svg>
  `

  return sharp(Buffer.from(svg)).jpeg().toBuffer()
}

test("getTableDividerSignatureFromBuffer extracts inner divider positions", async () => {
  const buffer = await createTableImageBuffer([0.28, 0.61])

  const signature = await getTableDividerSignatureFromBuffer(buffer)

  assert.equal(signature?.length, 2)
  assert.ok(Math.abs((signature?.[0] ?? 0) - 0.28) < 0.03)
  assert.ok(Math.abs((signature?.[1] ?? 0) - 0.61) < 0.03)
})

test("dividerSignaturesMatch rejects different table column layouts", () => {
  assert.equal(dividerSignaturesMatch([0.28, 0.61], [0.41]), false)
  assert.equal(dividerSignaturesMatch([0.28, 0.61], [0.29, 0.60]), true)
  assert.equal(dividerSignaturesMatch([0.28, 0.61], null), false)
  assert.equal(dividerSignaturesMatch([], []), false)
})
