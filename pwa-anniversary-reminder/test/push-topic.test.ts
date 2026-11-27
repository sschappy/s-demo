import { describe, expect, it } from 'vitest'
import { toPushTopic } from '../worker/push'

/**
 * 回归测试：APNs 拒绝过 topic。
 *
 * 实际发生在 2026-11-27：cron 推送失败，last_error 为
 * {"reason":"BadWebPushTopic"}。
 * 原因是 tag 用了 `anniv-<uuid>`（42 字符），超出 RFC 8030 的 32 字符上限。
 */

const TOPIC_MAX = 32

describe('toPushTopic', () => {
  it('短且合法的 tag 原样返回', () => {
    expect(toPushTopic('anniv-spike')).toBe('anniv-spike')
    expect(toPushTopic('abc123')).toBe('abc123')
    expect(toPushTopic('a_b-c')).toBe('a_b-c')
  })

  it('恰好 32 字符的合法 tag 原样返回', () => {
    const t = 'a'.repeat(32)
    expect(toPushTopic(t)).toBe(t)
  })

  it('超长 tag 被转换成合法长度', () => {
    const t = 'anniv-56d0d537-56b6-4064-b088-f4b2ce1b7ad9'
    const out = toPushTopic(t)
    expect(t.length).toBe(42)
    expect(out.length).toBeLessThanOrEqual(TOPIC_MAX)
  })

  it('33 字符的 tag 也被转换', () => {
    const out = toPushTopic('a'.repeat(33))
    expect(out.length).toBeLessThanOrEqual(TOPIC_MAX)
  })

  it('含非法字符的 tag 被转换（即使很短）', () => {
    // 空格、斜杠、中文都不是 URL-safe base64 字符
    for (const t of ['a b', 'a/b', '中文', 'a+b', 'a=b']) {
      const out = toPushTopic(t)
      expect(out).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(out.length).toBeLessThanOrEqual(TOPIC_MAX)
    }
  })

  it('所有输出都满足 RFC 8030 的字符集与长度限制', () => {
    const samples = [
      'anniv-spike',
      'anniv-56d0d537-56b6-4064-b088-f4b2ce1b7ad9',
      'x'.repeat(100),
      '中文标签',
      'a b c',
      '',
    ]
    for (const s of samples) {
      const out = toPushTopic(s)
      expect(out.length).toBeLessThanOrEqual(TOPIC_MAX)
      expect(out).toMatch(/^[A-Za-z0-9_-]+$/)
    }
  })

  it('同样的输入稳定得到同样的输出（通知才能正确聚合）', () => {
    const t = 'anniv-56d0d537-56b6-4064-b088-f4b2ce1b7ad9'
    expect(toPushTopic(t)).toBe(toPushTopic(t))
  })

  it('不同提醒的 tag 得到不同 topic（避免互相替换）', () => {
    const a = 'anniv-56d0d537-56b6-4064-b088-f4b2ce1b7ad9'
    const b = 'anniv-6c41de93-72b1-4521-a660-51f966299a65'
    expect(toPushTopic(a)).not.toBe(toPushTopic(b))
  })

  it('保留 anniv- 前缀便于识别来源', () => {
    const out = toPushTopic('anniv-56d0d537-56b6-4064-b088-f4b2ce1b7ad9')
    expect(out.startsWith('anniv-')).toBe(true)
  })

  it('大量 UUID 生成时碰撞极少', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 1000; i++) {
      seen.add(toPushTopic(`anniv-${i.toString().padStart(8, '0')}-xxxx-xxxx-xxxx-xxxxxxxxxxxx`))
    }
    // 1000 个样本用 32 位散列，理论碰撞概率极低
    expect(seen.size).toBeGreaterThan(995)
  })
})