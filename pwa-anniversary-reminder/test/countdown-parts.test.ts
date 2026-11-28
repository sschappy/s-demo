import { describe, expect, it } from 'vitest'
import { countdownParts, formatCountdown } from '../src/format'

/**
 * countdownParts 是列表卡片大号倒计时的数据源。
 * 它与 formatCountdown 必须给出一致的语义——
 * 一个用于大字排版，一个用于详情页的完整句子，
 * 如果两者对「同一天」判断不同，界面会出现自相矛盾的文案。
 */
describe('countdownParts', () => {
  it('当天：多种形态都标记为 today', () => {
    expect(countdownParts(0, 0)).toEqual({ value: '马上', unit: '', tone: 'today' })
    expect(countdownParts(0, 30)).toEqual({ value: '30', unit: '分钟后', tone: 'today' })
    expect(countdownParts(0, 180)).toEqual({ value: '3', unit: '小时后', tone: 'today' })
    expect(countdownParts(0, 900)).toEqual({ value: '今天', unit: '', tone: 'today' })
  })

  it('明天后天用词形，不是数字', () => {
    expect(countdownParts(1, 0).value).toBe('明天')
    expect(countdownParts(2, 0).value).toBe('后天')
    expect(countdownParts(1, 0).tone).toBe('soon')
  })

  it('3–29 天显示数字 + 天', () => {
    expect(countdownParts(3, 0)).toEqual({ value: '3', unit: '天', tone: 'soon' })
    expect(countdownParts(29, 0)).toEqual({ value: '29', unit: '天', tone: 'soon' })
  })

  it('30 天以上换算成月', () => {
    expect(countdownParts(30, 0)).toEqual({ value: '1', unit: '个月', tone: 'normal' })
    expect(countdownParts(100, 0)).toEqual({ value: '3', unit: '个月', tone: 'normal' })
    expect(countdownParts(364, 0).unit).toBe('个月')
  })

  it('一年以上换算成年', () => {
    expect(countdownParts(365, 0)).toEqual({ value: '1', unit: '年', tone: 'far' })
    expect(countdownParts(800, 0)).toEqual({ value: '2', unit: '年', tone: 'far' })
  })

  it('已过期显示天前，不算紧急', () => {
    expect(countdownParts(-5, 0)).toEqual({ value: '5', unit: '天前', tone: 'far' })
  })

  it('与 formatCountdown 对同一天保持一致', () => {
    // 只有人读得懂的两种形态才逐字比对，数字形态各自表达
    expect(countdownParts(1, 0).value).toBe(formatCountdown(1, 0))
    expect(countdownParts(2, 0).value).toBe(formatCountdown(2, 0))
    expect(countdownParts(0, 0).value).toBe(formatCountdown(0, 0))
    expect(countdownParts(0, 900).value).toBe(formatCountdown(0, 900))
  })

  it('tone 随距离单调变化', () => {
    expect(countdownParts(0, 60).tone).toBe('today')
    expect(countdownParts(2, 0).tone).toBe('soon')
    expect(countdownParts(10, 0).tone).toBe('soon')
    expect(countdownParts(60, 0).tone).toBe('normal')
    expect(countdownParts(400, 0).tone).toBe('far')
  })
})