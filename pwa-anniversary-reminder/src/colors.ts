/**
 * 每条纪念日的主题色。
 *
 * 设计要点：
 *   1. 颜色标识的是「身份」而不是「紧急度」。
 *      紧急度用别的方式表达（倒计时数字的字重、今天的边框），
 *      两者不该抢同一个视觉通道——否则「今天的红色」会
 *      和「这条提醒的红色」混淆。
 *   2. 深浅模式各一套色板。同一个 'rose' 在浅色下是柔和的粉，
 *      在深色下是压暗的酒红，各自适配背景亮度。
 *   3. 色值放在 CSS 变量里，JS 只负责给一个稳定的标识，
 *      这样调色不需要改组件。
 */

/** 可选的颜色标识，顺序即选择器里的展示顺序 */
export const COLOR_KEYS = [
  'rose',
  'amber',
  'lime',
  'teal',
  'sky',
  'indigo',
  'violet',
  'slate',
] as const

export type ColorKey = (typeof COLOR_KEYS)[number]

/** 中文名，用于新建表单里的选择提示 */
export const COLOR_LABELS: Record<ColorKey, string> = {
  rose: '玫红',
  amber: '琥珀',
  lime: '青柠',
  teal: '青碧',
  sky: '天蓝',
  indigo: '靛蓝',
  violet: '紫罗兰',
  slate: '石墨',
}

function isColorKey(v: unknown): v is ColorKey {
  return typeof v === 'string' && (COLOR_KEYS as readonly string[]).includes(v)
}

/**
 * 取一条纪念日应该用的颜色。
 *
 * 优先用用户存的 color；没有就按 id 哈希兜底。
 * 兜底很重要：升级前的旧数据 color 为 NULL，
 * 不给兜底的话所有旧纪念日会是同一个颜色。
 */
export function resolveColor(color: string | null | undefined, id: string): ColorKey {
  if (isColorKey(color)) return color
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0
  }
  return COLOR_KEYS[Math.abs(hash) % COLOR_KEYS.length] ?? 'slate'
}

/**
 * 新建时的默认色：选一个当前还没被用过的。
 *
 * 全是「新建就用同一色」的话，前几条会撞色，分不清。
 * 这里按已有数量轮转，用完一圈再重复。
 */
export function defaultColorFor(existingColors: Array<string | null | undefined>, id: string): ColorKey {
  const used = new Set(existingColors.filter(isColorKey))
  for (const k of COLOR_KEYS) {
    if (!used.has(k)) return k
  }
  // 所有颜色都用过了，按 id 哈希随便挑一个
  return resolveColor(null, id)
}