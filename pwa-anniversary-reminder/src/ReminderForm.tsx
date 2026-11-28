import { useState } from 'react'
import { ApiError, type ReminderDTO, type ReminderPayload } from './api-client'
import { lunarDayName, lunarMonthName } from './format'
import { COLOR_KEYS, COLOR_LABELS, defaultColorFor, type ColorKey } from './colors'

/**
 * 新增/编辑表单。
 *
 * 农历输入的特殊性：
 *   - 月份用负值表示闰月，所以用「闰月 checkbox + 月份 select」收集，
 *     提交时再转成负值
 *   - 日期选 1–30（农历没有三十一）
 *   - 编辑已有提醒时，如果原值是负月份，勾上闰月并显示对应平月
 */

const ADVANCE_PRESETS = [
  { minutes: 0, label: '当天' },
  { minutes: 60, label: '提前 1 小时' },
  { minutes: 1440, label: '提前 1 天' },
  { minutes: 2880, label: '提前 2 天' },
  { minutes: 4320, label: '提前 3 天' },
  { minutes: 10080, label: '提前 1 周' },
]

interface Props {
  initial: ReminderDTO | null
  /** 当前已有的颜色，用于给新建的纪念日挑一个还没被占用的 */
  usedColors?: Array<string | null>
  onSave: (payload: ReminderPayload) => Promise<void>
  onCancel: () => void
}

export function ReminderForm({ initial, usedColors = [], onSave, onCancel }: Props) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [note, setNote] = useState(initial?.note ?? '')
  const [calendarType, setCalendarType] = useState<'solar' | 'lunar'>(
    initial?.calendarType ?? 'solar',
  )

  // 农历负月份 → 平月 + 闰月标记
  const initialIsLeap = (initial?.month ?? 1) < 0
  const [month, setMonth] = useState(Math.abs(initial?.month ?? 1))
  const [isLeap, setIsLeap] = useState(initialIsLeap)
  const [day, setDay] = useState(initial?.day ?? 1)
  const [year, setYear] = useState(initial?.year ?? new Date().getFullYear())

  const [repeatType, setRepeatType] = useState<ReminderPayload['repeatType']>(
    initial?.repeatType ?? 'yearly',
  )
  const [repeatInterval, setRepeatInterval] = useState(initial?.repeatInterval ?? 1)
  const [timeOfDay, setTimeOfDay] = useState(initial?.timeOfDay ?? '09:00')
  const [advances, setAdvances] = useState<number[]>(initial?.advanceMinutes ?? [0])
  // 主题色：新建时由外层传入「未被占用的默认色」，编辑时沿用原色
  const [color, setColor] = useState<ColorKey>(() => {
    if (initial) {
      // 编辑：沿用原色；旧数据没有颜色则按 id 兜底
      return (initial.color as ColorKey) || defaultColorFor([], initial.id)
    }
    // 新建：挑一个还没被占用的，避免前几条撞色
    return defaultColorFor(usedColors, 'new')
  })
  const [customAdvanceValue, setCustomAdvanceValue] = useState('')
  const [customAdvanceUnit, setCustomAdvanceUnit] = useState<'minutes' | 'hours' | 'days'>('days')

  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [busy, setBusy] = useState(false)

  function toggleAdvance(minutes: number) {
    setAdvances((prev) =>
      prev.includes(minutes) ? prev.filter((m) => m !== minutes) : [...prev, minutes].sort((a, b) => a - b),
    )
  }

  function addCustomAdvance() {
    const n = Number(customAdvanceValue)
    if (!Number.isFinite(n) || n <= 0) {
      setError('请输入有效的数字')
      return
    }
    const mult = customAdvanceUnit === 'minutes' ? 1 : customAdvanceUnit === 'hours' ? 60 : 1440
    const minutes = Math.round(n * mult)
    if (minutes > 365 * 1440) {
      setError('提前量不能超过一年')
      return
    }
    setAdvances((prev) => (prev.includes(minutes) ? prev : [...prev, minutes].sort((a, b) => a - b)))
    setCustomAdvanceValue('')
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setFieldError('')

    const payload: ReminderPayload = {
      title: title.trim(),
      note: note.trim() || null,
      calendarType,
      year,
      // 闰月用负值
      month: calendarType === 'lunar' && isLeap ? -month : month,
      day,
      repeatType,
      repeatInterval,
      // 补成两位，避免后端收到 "9:00"
      timeOfDay: normalizeTime(timeOfDay),
      timezone: 'Asia/Shanghai',
      advanceMinutes: advances.length > 0 ? advances : [0],
      color,
      active: initial?.active ?? true,
    }

    if (!payload.title) {
      setFieldError('title')
      setError('请填写标题')
      return
    }

    setBusy(true)
    try {
      await onSave(payload)
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
        if (err.field) setFieldError(err.field)
      } else {
        setError('保存失败')
      }
    } finally {
      setBusy(false)
    }
  }

  const maxDay = calendarType === 'lunar' ? 30 : new Date(Date.UTC(year, month, 0)).getUTCDate()

  return (
    <div className="app">
      <header className="header">
        <h1>{initial ? '编辑纪念日' : '添加纪念日'}</h1>
      </header>

      <form onSubmit={submit} className="form">
        <FormRow label="标题" error={fieldError === 'title'}>
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="比如：结婚纪念日"
            maxLength={100}
            disabled={busy}
          />
        </FormRow>

        <FormRow label="备注">
          <input
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="可选"
            maxLength={500}
            disabled={busy}
          />
        </FormRow>

        <FormRow label="颜色">
          <div className="color-picker">
            {COLOR_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                className={`color-dot c-${k} ${color === k ? 'color-dot-active' : ''}`}
                onClick={() => setColor(k)}
                disabled={busy}
                aria-label={COLOR_LABELS[k]}
                title={COLOR_LABELS[k]}
              />
            ))}
          </div>
        </FormRow>

        <FormRow label="日历">
          <div className="segmented">
            <button
              type="button"
              className={calendarType === 'solar' ? 'seg active' : 'seg'}
              onClick={() => setCalendarType('solar')}
              disabled={busy}
            >
              公历
            </button>
            <button
              type="button"
              className={calendarType === 'lunar' ? 'seg active' : 'seg'}
              onClick={() => setCalendarType('lunar')}
              disabled={busy}
            >
              农历
            </button>
          </div>
        </FormRow>

        <FormRow label="日期" error={fieldError === 'day' || fieldError === 'month'}>
          <div className="date-row">
            <input
              className="input input-year"
              type="number"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              min={1900}
              max={2200}
              disabled={busy}
            />
            <select
              className="input"
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              disabled={busy}
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>
                  {calendarType === 'lunar' ? lunarMonthName(m) : `${m} 月`}
                </option>
              ))}
            </select>
            <select
              className="input"
              value={day}
              onChange={(e) => setDay(Number(e.target.value))}
              disabled={busy}
            >
              {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {calendarType === 'lunar' ? lunarDayName(d) : `${d} 日`}
                </option>
              ))}
            </select>
          </div>
          {calendarType === 'lunar' && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={isLeap}
                onChange={(e) => setIsLeap(e.target.checked)}
                disabled={busy}
              />
              <span>闰月（这个月在某些年份不存在时，按平月提醒）</span>
            </label>
          )}
        </FormRow>

        <FormRow label="重复">
          <div className="repeat-row">
            <select
              className="input"
              value={repeatType}
              onChange={(e) => setRepeatType(e.target.value as ReminderPayload['repeatType'])}
              disabled={busy}
            >
              <option value="none">仅一次</option>
              <option value="daily">每 N 天</option>
              <option value="weekly">每 N 周</option>
              <option value="monthly">每 N 月</option>
              <option value="yearly">每 N 年</option>
            </select>
            {repeatType !== 'none' && (
              <input
                className="input input-interval"
                type="number"
                value={repeatInterval}
                onChange={(e) => setRepeatInterval(Number(e.target.value))}
                min={1}
                max={365}
                disabled={busy}
              />
            )}
          </div>
        </FormRow>

        <FormRow label="提醒时间">
          <input
            className="input"
            type="time"
            value={normalizeTime(timeOfDay)}
            onChange={(e) => setTimeOfDay(e.target.value)}
            disabled={busy}
          />
        </FormRow>

        <FormRow label="提前提醒">
          <div className="advance-chips">
            {ADVANCE_PRESETS.map((p) => (
              <button
                key={p.minutes}
                type="button"
                className={advances.includes(p.minutes) ? 'chip chip-active' : 'chip'}
                onClick={() => toggleAdvance(p.minutes)}
                disabled={busy}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="custom-advance">
            <input
              className="input input-custom"
              type="number"
              value={customAdvanceValue}
              onChange={(e) => setCustomAdvanceValue(e.target.value)}
              placeholder="自定义"
              min={1}
              disabled={busy}
            />
            <select
              className="input"
              value={customAdvanceUnit}
              onChange={(e) =>
                setCustomAdvanceUnit(e.target.value as 'minutes' | 'hours' | 'days')
              }
              disabled={busy}
            >
              <option value="minutes">分钟前</option>
              <option value="hours">小时前</option>
              <option value="days">天前</option>
            </select>
            <button type="button" className="btn-small" onClick={addCustomAdvance} disabled={busy}>
              添加
            </button>
          </div>
          {advances.length === 0 && <p className="form-hint">至少选一个，默认当天</p>}
        </FormRow>

        {error && <p className="form-error">{error}</p>}

        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn" disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </form>
    </div>
  )
}

function FormRow({
  label,
  error,
  children,
}: {
  label: string
  error?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={`form-row ${error ? 'form-row-error' : ''}`}>
      <label className="form-label">{label}</label>
      <div className="form-control">{children}</div>
    </div>
  )
}

/** "9:00" → "09:00"，供 <input type="time"> 使用 */
function normalizeTime(t: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t)
  if (!m) return '09:00'
  return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`
}