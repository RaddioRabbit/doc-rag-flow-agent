const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
])
const GIF87A_SIGNATURE = Buffer.from("GIF87a", "ascii")
const GIF89A_SIGNATURE = Buffer.from("GIF89a", "ascii")
const RIFF_SIGNATURE = Buffer.from("RIFF", "ascii")
const WEBP_SIGNATURE = Buffer.from("WEBP", "ascii")
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3,
  0xc5, 0xc6, 0xc7,
  0xc9, 0xca, 0xcb,
  0xcd, 0xce, 0xcf,
])

export function getImageSizeFromBuffer(
  buffer: Buffer
): { width: number; height: number } | null {
  if (buffer.length < 10) return null

  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return getPngSize(buffer)
  }

  const gifSignature = buffer.subarray(0, 6)
  if (
    gifSignature.equals(GIF87A_SIGNATURE) ||
    gifSignature.equals(GIF89A_SIGNATURE)
  ) {
    return getGifSize(buffer)
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    return getJpegSize(buffer)
  }

  if (
    buffer.subarray(0, 4).equals(RIFF_SIGNATURE) &&
    buffer.subarray(8, 12).equals(WEBP_SIGNATURE)
  ) {
    return getWebpSize(buffer)
  }

  return null
}

function getPngSize(
  buffer: Buffer
): { width: number; height: number } | null {
  if (buffer.length < 24) return null
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  }
}

function getGifSize(
  buffer: Buffer
): { width: number; height: number } | null {
  if (buffer.length < 10) return null
  return {
    width: buffer.readUInt16LE(6),
    height: buffer.readUInt16LE(8),
  }
}

function getJpegSize(
  buffer: Buffer
): { width: number; height: number } | null {
  let offset = 2

  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1
      continue
    }

    let markerOffset = offset + 1
    while (markerOffset < buffer.length && buffer[markerOffset] === 0xff) {
      markerOffset += 1
    }
    if (markerOffset >= buffer.length) return null

    const marker = buffer[markerOffset]
    offset = markerOffset + 1

    if (marker === 0xd8 || marker === 0xd9) {
      continue
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }

    if (offset + 1 >= buffer.length) return null
    const segmentLength = buffer.readUInt16BE(offset)
    if (segmentLength < 2) return null

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (offset + 6 >= buffer.length) return null
      return {
        height: buffer.readUInt16BE(offset + 3),
        width: buffer.readUInt16BE(offset + 5),
      }
    }

    offset += segmentLength
  }

  return null
}

function getWebpSize(
  buffer: Buffer
): { width: number; height: number } | null {
  if (buffer.length < 30) return null

  const chunkType = buffer.toString("ascii", 12, 16)
  if (chunkType === "VP8X") {
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
    }
  }

  if (chunkType === "VP8L") {
    if (buffer.length < 25) return null
    const b0 = buffer[21]
    const b1 = buffer[22]
    const b2 = buffer[23]
    const b3 = buffer[24]
    return {
      width: 1 + (((b1 & 0x3f) << 8) | b0),
      height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
    }
  }

  if (chunkType === "VP8 ") {
    if (buffer.length < 30) return null
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    }
  }

  return null
}
