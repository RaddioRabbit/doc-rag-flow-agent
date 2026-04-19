import sharp from "sharp"

const TITLE_SIGNATURE_WIDTH = 64
const TITLE_SIGNATURE_HEIGHT = 16
const TITLE_TOP_RATIO = 0.16
const TITLE_HORIZONTAL_MARGIN_RATIO = 0.15
const MIN_DARK_PIXEL_RATIO = 0.02
const DARK_PIXEL_THRESHOLD = 220
const TITLE_BOUNDARY_PADDING = 4

export async function getTableTitleSignatureFromBuffer(
  buffer: Buffer
): Promise<string | null> {
  const metadata = await sharp(buffer).metadata()
  if (!metadata.width || !metadata.height) return null

  const left = Math.max(
    0,
    Math.floor(metadata.width * TITLE_HORIZONTAL_MARGIN_RATIO)
  )
  const top = 0
  const width = Math.max(1, metadata.width - left * 2)
  const height = Math.max(1, Math.floor(metadata.height * TITLE_TOP_RATIO))

  const { data } = await sharp(buffer)
    .extract({ left, top, width, height })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const cropWidth = width
  const cropHeight = height
  let minX = cropWidth
  let minY = cropHeight
  let maxX = -1
  let maxY = -1
  let darkPixels = 0

  for (let y = 0; y < cropHeight; y++) {
    for (let x = 0; x < cropWidth; x++) {
      const value = data[y * cropWidth + x]
      if (value >= DARK_PIXEL_THRESHOLD) continue

      darkPixels += 1
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }

  if (maxX < minX || maxY < minY) return null
  if (
    darkPixels / Math.max(1, cropWidth * cropHeight) <
    MIN_DARK_PIXEL_RATIO
  ) {
    return null
  }

  const boundedLeft = Math.max(0, minX - TITLE_BOUNDARY_PADDING)
  const boundedTop = Math.max(0, minY - TITLE_BOUNDARY_PADDING)
  const boundedWidth = Math.min(
    cropWidth - boundedLeft,
    maxX - minX + 1 + TITLE_BOUNDARY_PADDING * 2
  )
  const boundedHeight = Math.min(
    cropHeight - boundedTop,
    maxY - minY + 1 + TITLE_BOUNDARY_PADDING * 2
  )

  const bounded = await sharp(data, {
    raw: {
      width: cropWidth,
      height: cropHeight,
      channels: 1,
    },
  })
    .extract({
      left: boundedLeft,
      top: boundedTop,
      width: boundedWidth,
      height: boundedHeight,
    })
    .resize(TITLE_SIGNATURE_WIDTH, TITLE_SIGNATURE_HEIGHT, {
      fit: "fill",
    })
    .raw()
    .toBuffer({ resolveWithObject: true })

  const average =
    bounded.data.reduce((sum, value) => sum + value, 0) /
    Math.max(1, bounded.data.length)
  let boundedDarkPixels = 0
  const bits = Array.from(bounded.data, (value) => {
    const bit = value < average ? "1" : "0"
    if (bit === "1") boundedDarkPixels += 1
    return bit
  }).join("")

  if (boundedDarkPixels / Math.max(1, bits.length) < MIN_DARK_PIXEL_RATIO) {
    return null
  }

  return bits
}

export function getTitleSignatureDistance(
  left: string | null,
  right: string | null
): number | null {
  if (!left || !right || left.length === 0 || right.length === 0) return null
  if (left.length !== right.length) return null

  let mismatches = 0
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) mismatches += 1
  }

  return mismatches / left.length
}
