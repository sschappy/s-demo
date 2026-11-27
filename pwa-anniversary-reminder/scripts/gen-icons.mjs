/**
 * 生成 PWA 图标（纯 Node，无第三方依赖）。
 *
 * 画一个简单的圆角方块 + 白色齿轮/日历形状，
 * 用最基础的 PNG 编码（无压缩滤波）保证不引入依赖。
 *
 * 用法：node scripts/gen-icons.mjs
 */

import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const BG = [79, 70, 229] // #4f46e5 靛蓝
const FG = [255, 255, 255]

/** 生成 RGBA 像素缓冲 */
function renderIcon(size) {
  const px = new Uint8Array(size * size * 4)
  const cx = size / 2
  const cy = size / 2
  const radius = size * 0.42

  // 圆角半径
  const corner = size * 0.18

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4

      // 圆角矩形背景判定
      const dx = Math.max(corner - x, 0, x - (size - corner))
      const dy = Math.max(corner - y, 0, y - (size - corner))
      const outside = Math.hypot(dx, dy) > corner

      if (outside) {
        // 圆角外完全透明
        px[i + 3] = 0
        continue
      }

      px[i] = BG[0]
      px[i + 1] = BG[1]
      px[i + 2] = BG[2]
      px[i + 3] = 255

      // 中央画一个圆环（象征日期/时钟）
      const ringOuter = radius * 0.62
      const ringInner = radius * 0.44
      const dist = Math.hypot(x - cx, y - cy)

      if (dist <= ringOuter && dist >= ringInner) {
        px[i] = FG[0]
        px[i + 1] = FG[1]
        px[i + 2] = FG[2]
      }

      // 顶部一根短横线（时钟指针简化）
      const barW = size * 0.045
      if (
        Math.abs(x - cx) <= barW &&
        y >= cy - ringInner * 0.75 &&
        y <= cy + barW
      ) {
        px[i] = FG[0]
        px[i + 1] = FG[1]
        px[i + 2] = FG[2]
      }
    }
  }
  return px
}

/** 把 RGBA 缓冲编码成 PNG */
function encodePng(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter type 0 (None)
    rgba.copy
    Buffer.from(rgba.buffer, rgba.byteOffset + y * size * 4, size * 4).copy(
      raw,
      y * (size * 4 + 1) + 1,
    )
  }

  const idat = deflateSync(raw, { level: 9 })

  const chunks = []
  chunks.push(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  chunks.push(makeChunk('IHDR', ihdr))
  chunks.push(makeChunk('IDAT', idat))
  chunks.push(makeChunk('IEND', Buffer.alloc(0)))

  return Buffer.concat(chunks)
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

const targets = [
  ['public/icons/icon-180.png', 180],
  ['public/icons/icon-192.png', 192],
  ['public/icons/icon-512.png', 512],
]

for (const [path, size] of targets) {
  mkdirSync(dirname(path), { recursive: true })
  const png = encodePng(size, renderIcon(size))
  writeFileSync(path, png)
  console.log(`✓ ${path} (${size}x${size}, ${png.length} bytes)`)
}