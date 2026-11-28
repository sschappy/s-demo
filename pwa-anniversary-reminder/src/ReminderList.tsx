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
import { countdownParts } from './format'
import { resolveColor } from './colors'
import { IconCalendarHeart, IconPlus } from './icons'
import { ReminderForm } from './ReminderForm'
import { ReminderDetail } from './ReminderDetail'
import { SwipeRow } from './SwipeRow'

/**
 * 纪念日列表。
 *
 * 卡片上只显示「名称 + 倒计时」——纪念日 app 的核心问题就是
 * 「还有多久」，其余信息（日期、重复、提前量、备注）全部移入详情页。
 *
 * 三个视图：
 *   list    —— 卡片列表
 *   detail  —— 单条详情
 *   editing —— 新增 / 编辑表单
 */
type View =
  | { kind: 'list' }
  | { kind: 'detail'; id: string }
  | { kind: 'editing'; target: ReminderDTO | 'new' }

export function ReminderList() {
  const [reminders, setReminders] = useState<ReminderDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<View>({ kind: 'list' })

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
    if (view.kind !== 'editing') return
    if (view.target === 'new') {
      await createReminder(payload)
    } else {
      await updateReminder(view.target.id, payload)
    }
    setView({ kind: 'list' })
    await reload()
  }

  async function handleDelete(r: ReminderDTO) {
    if (!confirm(`确定删除「${r.title}」？`)) return
    setBusy(true)
    setError('')
    try {
      await deleteReminder(r.id)
      setView({ kind: 'list' })
      await reload()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive(r: ReminderDTO) {
    setBusy(true)
    setError('')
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
        color: r.color,
        active: !r.active,
      })
      await reload()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  // ---- 编辑视图 ----
  if (view.kind === 'editing') {
    return (
      <ReminderForm
        initial={view.target === 'new' ? null : view.target}
        usedColors={reminders.map((r) => r.color)}
        onSave={handleSave}
        onCancel={() => setView({ kind: 'list' })}
      />
    )
  }

  // ---- 详情视图 ----
  if (view.kind === 'detail') {
    const target = reminders.find((r) => r.id === view.id)
    // 数据被删掉了（比如另一个设备上删的），退回列表
    if (!target) {
      setView({ kind: 'list' })
      return null
    }
    return (
      <ReminderDetail
        reminder={target}
        busy={busy}
        error={error}
        onBack={() => {
          setError('')
          setView({ kind: 'list' })
        }}
        onEdit={() => setView({ kind: 'editing', target })}
        onToggleActive={() => void toggleActive(target)}
        onDelete={() => void handleDelete(target)}
      />
    )
  }

  // 活跃优先，其次按下次发生时间升序；没有下次的排最后
  const sorted = [...reminders].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    const an = a.next?.atMs ?? Number.MAX_SAFE_INTEGER
    const bn = b.next?.atMs ?? Number.MAX_SAFE_INTEGER
    return an - bn
  })

  return (
    <div className="app">
      <header className="header header-row">
        <div className="brand">
          <span className="brand-icon">
            <IconCalendarHeart size={28} />
          </span>
          <div className="brand-text">
            <h1>纪念日</h1>
            <p className="subtitle">
              {reminders.length === 0 ? '还没有纪念日' : `共 ${reminders.length} 个`}
            </p>
          </div>
        </div>
        <button
          className="icon-btn-add"
          onClick={() => setView({ kind: 'editing', target: 'new' })}
          aria-label="添加纪念日"
          title="添加纪念日"
        >
          <IconPlus size={22} />
        </button>
      </header>

      {error && <p className="form-error">{error}</p>}

      {loading ? (
        <p className="loading">加载中…</p>
      ) : sorted.length === 0 ? (
        <div className="empty">
          <div className="empty-art" aria-hidden="true" />
          <p>还没有纪念日</p>
          <p className="empty-hint">点下方按钮添加第一个</p>
        </div>
      ) : (
        <ul className="reminder-list">
          {sorted.map((r) => {
            const parts = r.next ? countdownParts(r.next.daysLeft, r.next.inMinutes) : null
            return (
              <li key={r.id} className={r.active ? '' : 'reminder-inactive'}>
                <SwipeRow
                  actions={
                    <>
                      <button
                        className="swipe-btn swipe-btn-pause"
                        onClick={() => void toggleActive(r)}
                        disabled={busy}
                      >
                        {r.active ? '暂停' : '启用'}
                      </button>
                      <button
                        className="swipe-btn swipe-btn-edit"
                        onClick={() => setView({ kind: 'editing', target: r })}
                      >
                        编辑
                      </button>
                    </>
                  }
                >
                  <button
                    className={`reminder-card c-${resolveColor(r.color, r.id)}`}
                    onClick={() => setView({ kind: 'detail', id: r.id })}
                  >
                    <span className="card-title">{r.title}</span>

                    <span className="card-right">
                      {parts ? (
                        <>
                          <span className="card-value">{parts.value}</span>
                          {parts.unit && <span className="card-unit">{parts.unit}</span>}
                        </>
                      ) : (
                        <span className="card-none">无后续</span>
                      )}
                    </span>
                  </button>
                </SwipeRow>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}