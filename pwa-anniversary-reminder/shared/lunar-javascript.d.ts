/**
 * lunar-javascript 的类型声明（手写最小集）。
 *
 * 该库无官方类型，也没有 @types 包。这里只声明本项目实际用到的 API，
 * 并在各方法旁注明「已实测确认」的行为，避免把想当然的签名写进来。
 */

declare module 'lunar-javascript' {
  /** 公历日期 */
  export class Solar {
    static fromYmd(year: number, month: number, day: number): Solar
    static fromYmdHms(
      year: number,
      month: number,
      day: number,
      hour: number,
      minute: number,
      second: number,
    ): Solar
    getYear(): number
    getMonth(): number
    getDay(): number
    getLunar(): Lunar
    toYmd(): string
  }

  /** 农历日期 */
  export class Lunar {
    /**
     * @param month 正数=平月，负数=闰月（-6 表示闰六月）
     * 非法日期会抛异常，例如：
     *   「only 29 days in lunar year 2025 month 2」
     *   「wrong lunar year 2026 month -6」
     */
    static fromYmd(year: number, month: number, day: number): Lunar
    getYear(): number
    /** 负数表示闰月 */
    getMonth(): number
    getDay(): number
    getSolar(): Solar
    /** 如「正」「冬」「腊」 */
    getMonthInChinese(): string
    /** 如「初一」「廿九」 */
    getDayInChinese(): string
    /** 向后推进 n 天，返回新的 Lunar 实例 */
    next(n: number): Lunar
    getYearShengXiao(): string
  }

  /** 农历年 */
  export class LunarYear {
    static fromYear(year: number): LunarYear
    getYear(): number
    /** 该年的闰月月份；0 表示无闰月。已实测：2020→4、2023→2、2025→6、2026→0 */
    getLeapMonth(): number
    /** 该年全部月份（含闰月，闰月 month 为负），按时间顺序 */
    getMonthsInYear(): LunarMonth[]
    getMonths(): LunarMonth[]
  }

  /** 农历月 */
  export class LunarMonth {
    /** 负数表示闰月 */
    getMonth(): number
    /** 该月天数，29 或 30 */
    getDayCount(): number
    getYear(): number
  }
}