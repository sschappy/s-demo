import { describe, expect, it } from 'vitest'
import { COLOR_KEYS, defaultColorFor, resolveColor } from '../src/colors'

describe('resolveColor', () => {
  it('合法标识原样返回', () => {
    for (const k of COLOR_KEYS) {
      expect(resolveColor(k, 'any-id')).toBe(k)
    }
  })

  it('null / 非法值按 id 哈希兜底', () => {
    expect(COLOR_KEYS).toContain(resolveColor(null, 'abc'))
    expect(COLOR_KEYS).toContain(resolveColor(undefined, 'abc'))
    expect(COLOR_KEYS).toContain(resolveColor('not-a-color', 'abc'))
    expect(COLOR_KEYS).toContain(resolveColor('', 'abc'))
  })

  it('同一个 id 每次兜底结果稳定（刷新页面不跳色）', () => {
    const a = resolveColor(null, 'reminder-123')
    const b = resolveColor(null, 'reminder-123')
    expect(a).toBe(b)
  })

  it('不同 id 大概率得到不同颜色', () => {
    const ids = ['id-1', 'id-2', 'id-3', 'id-4', 'id-5', 'id-6']
    const colors = new Set(ids.map((id) => resolveColor(null, id)))
    // 哈希有碰撞可能，但 6 个 id 至少该出现 3 种以上
    expect(colors.size).toBeGreaterThanOrEqual(3)
  })
})

describe('defaultColorFor', () => {
  it('返回第一个未被占用的颜色', () => {
    expect(defaultColorFor([], 'x')).toBe(COLOR_KEYS[0])
    expect(defaultColorFor(['rose'], 'x')).toBe(COLOR_KEYS[1])
    expect(defaultColorFor(['rose', 'amber'], 'x')).toBe(COLOR_KEYS[2])
  })

  it('忽略 null 与非法值', () => {
    expect(defaultColorFor([null, 'bad', 'rose'], 'x')).toBe(COLOR_KEYS[1])
  })

  it('所有颜色都被占用时仍返回一个合法值', () => {
    const all = [...COLOR_KEYS]
    const c = defaultColorFor(all, 'some-id')
    expect(COLOR_KEYS).toContain(c)
  })
})