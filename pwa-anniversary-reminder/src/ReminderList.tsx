import { useEffect, useState } from 'react'
import {
  ApiError,
  createReminder,
  deleteReminder,
  listReminders,
  updateReminder,
  type ReminderDTO,
  type ReminderPayload,
} from './api-client'
import { describeAdvance, describeDate, describeRepeat, formatCountdown } from './format'
import { ReminderForm } from './ReminderForm'

/** 纪念日列表 + 新增/编辑/删除 */
export function ReminderList() {
  const [reminders, setReminders] = useState<ReminderDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<ReminderDTO | 'new' | null>(null)

  async function reload() {
    setLoading(true)
    setError('')
    try {
      const data = await listReminders()
      setReminders(data.reminders)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void reload()
  }, [])

  async function handleSave(payload: ReminderPayload) {
    if (editing === 'new') {
      await createReminder(payload)
    } else if (editing) {
      await updateReminder(editing.id, payload)
    }
    setEditing(null)
    await reload()
  }

  async function handleDelete(r: ReminderDTO) {
    if (!confirm(`确定删除「${r.title}」？`)) return
    try {
      await deleteReminder(r.id)
      await reload()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '删除失败')
    }
  }

  async function toggleActive(r: ReminderDTO) {
    try {
      await updateReminder(r.id, {
        title: r.title,
        note: r.note,
        calendarType: r.calendarType,
        year: r.year,
        month: r.month,
        day: r.day,
        repeatType: r.repeatType,
        repeatInterval: r.repeatInterval,
        timeOfDay: r.timeOfDay,
        timezone: r.timezone,
        advanceMinutes: r.advanceMinutes,
        active: !r.active,
      })
      await reload()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '操作失败')
    }
  }

  if (editing) {
    return (
      <ReminderForm
        initial={editing === 'new' ? null : editing}
        onSave={handleSave}
        onCancel={() => setEditing(null)}
      />
    )
  }

  const sorted = [...reminders].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    const an = a.next?.atMs ?? Number.MAX_SAFE_INTEGER
    const bn = b.next?.atMs ?? Number.MAX_SAFE_INTEGER
    return an - bn
  })

  return (
    <div className="app">
      <header className="header">
        <h1>纪念日</h1>
        <p className="subtitle">
          {reminders.length === 0 ? '还没有纪念日' : `共 ${reminders.length} 个`}
        </p>
      </header>

      {error && <p className="form-error">{error}</p>}

      {loading ? (
        <p className="loading">加载中…</p>
      ) : sorted.length === 0 ? (
        <div className="empty">
          <p>还没有纪念日</p>
          <p className="empty-hint">点下方按钮添加第一个</p>
        </div>
      ) : (
        <ul className="reminder-list">
          {sorted.map((r) => (
            <li key={r.id} className={`reminder-card ${r.active ? '' : 'reminder-inactive'}`}>
              <div className="reminder-main">
                <div className="reminder-title-row">
                  <span className="reminder-title">{r.title}</span>
                  {!r.active && <span className="tag-inactive">已暂停</span>}
                </div>
                <div className="reminder-meta">
                  {describeDate(r)} · {describeRepeat(r.repeatType, r.repeatInterval)} ·{' '}
                  {r.timeOfDay}
                </div>
                {r.advanceMinutes.length > 0 && (
                  <div className="reminder-advance">
                    {r.advanceMinutes.map(describeAdvance).join(' / ')}
                  </div>
                )}
                {r.note && <div className="reminder-note">{r.note}</div>}
              </div>

              <div className="reminder-side">
                {r.next ? (
                  <>
                    <div className="countdown">{formatCountdown(r.next.daysLeft, r.next.inMinutes)}</div>
                    <div className="next-date">
                      {r.next.localDate}
                      {r.next.lunarLabel && `（${r.next.lunarLabel}）`}
                    </div>
                  </>
                ) : (
                  <div className="countdown countdown-none">无后续</div>
                )}
              </div>

              <div className="reminder-actions">
                <button className="link-btn" onClick={() => setEditing(r)}>
                  编辑
                </button>
                <button className="link-btn" onClick={() => void toggleActive(r)}>
                  {r.active ? '暂停' : '启用'}
                </button>
                <button className="link-btn link-danger" onClick={() => void handleDelete(r)}>
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <button className="btn" onClick={() => setEditing('new')}>
        + 添加纪念日
      </button>
    </div>
  )
}