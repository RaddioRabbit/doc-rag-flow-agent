import sharp from "sharp"

const SIGNATURE_IMAGE_SIZE = 256
const DARK_PIXEL_THRESHOLD = 185
const MIN_VERTICAL_LINE_RATIO = 0.72
const EDGE_MARGIN_RATIO = 0.03

export async function getTableDividerSignatureFromBuffer(
  buffer: Buffer
): Promise<number[] | null> {
  const { data, info } = await sharp(buffer)
    .greyscale()
    .resize(SIGNATURE_IMAGE_SIZE, SIGNATURE_IMAGE_SIZE, {
      fit: "fill",
    })
    .raw()
    .toBuffer({ resolveWithObject: true })

  if (!info.width || !info.height) return null

  const darkRatios: number[] = []
  for (let x = 0; x < info.width; x++) {
    let darkPixels = 0
    for (let y = 0; y < info.height; y++) {
      const value = data[y * info.width + x]
      if (value < DARK_PIXEL_THRESHOLD) darkPixels += 1
    }
    darkRatios.push(darkPixels / info.height)
  }

  const clusters: Array<{ start: number; end: number }> = []
  let clusterStart: number | null = null
  for (let index = 0; index < darkRatios.length; index++) {
    if (darkRatios[index] >= MIN_VERTICAL_LINE_RATIO) {
      if (clusterStart === null) clusterStart = index
      continue
    }

    if (clusterStart !== null) {
      clusters.push({ start: clusterStart, end: index - 1 })
      clusterStart = null
    }
  }
  if (clusterStart !== null) {
    clusters.push({ start: clusterStart, end: darkRatios.length - 1 })
  }

  if (clusters.length === 0) return []

  const edgeMargin = Math.round(info.width * EDGE_MARGIN_RATIO)
  return clusters
    .map((cluster) => (cluster.start + cluster.end) / 2 / info.width)
    .filter((center) => {
      const x = Math.round(center * info.width)
      return x > edgeMargin && x < info.width - edgeMargin
    })
}

export function dividerSignaturesMatch(
  left: number[] | null,
  right: number[] | null,
  tolerance = 0.025
): boolean {
  if (!left || !right) return false
  if (left.length === 0 || right.length === 0) return false
  if (left.length !== right.length) return false

  return left.every((value, index) => Math.abs(value - right[index]) <= tolerance)
}
