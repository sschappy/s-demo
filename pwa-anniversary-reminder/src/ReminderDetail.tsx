import { ApiError, type ReminderDTO, type ReminderPayload } from './api-client'
import { describeAdvance, describeDate, describeRepeat, formatCountdown, countdownParts } from './format'
import { resolveColor } from './colors'
import { IconBack, IconEdit } from './icons'

/**
 * 纪念日详情页。
 *
 * 列表卡片只留「名称 + 倒计时」，其余信息全在这里：
 * 日期、重复规则、提前提醒、备注，以及编辑/暂停/删除。
 *
 * 为什么管理动作两个地方都有（左滑 + 这里）：
 * 左滑是快捷方式，但可发现性差——不知道能滑的人永远找不到。
 * 详情页里放一份显式的按钮，保证任何人不靠猜也能操作。
 */

interface Props {
  reminder: ReminderDTO
  onBack: () => void
  onEdit: () => void
  onToggleActive: () => void
  onDelete: () => void
  busy: boolean
  error: string
}

export function ReminderDetail({
  reminder,
  onBack,
  onEdit,
  onToggleActive,
  onDelete,
  busy,
  error,
}: Props) {
  const r = reminder
  const parts = r.next ? countdownParts(r.next.daysLeft, r.next.inMinutes) : null

  return (
    <div className="app">
      <header className="detail-header">
        <button className="back-btn" onClick={onBack} aria-label="返回">
          <IconBack size={22} />
        </button>
        <button className="icon-btn-edit" onClick={onEdit} disabled={busy} aria-label="编辑" title="编辑">
          <IconEdit size={20} />
        </button>
      </header>

      {error && <p className="form-error">{error}</p>}

      {/* 主视觉：名称 + 大号倒计时，背景渐变由 tone-* 类决定 */}
      <div className={`detail-hero c-${resolveColor(r.color, r.id)}`}>
        <h1 className="detail-title">{r.title}</h1>

        {parts ? (
          <>
            <div className="hero-countdown">
              <span className="hero-value">{parts.value}</span>
              {parts.unit && <span className="hero-unit">{parts.unit}</span>}
            </div>
            <p className="hero-sub">
              {r.next?.localDate}
              {r.next?.lunarLabel && ` · ${r.next.lunarLabel}`}
            </p>
            <p className="hero-sentence">
              {formatCountdown(r.next!.daysLeft, r.next!.inMinutes)}
            </p>
          </>
        ) : (
          <p className="hero-empty">没有后续提醒</p>
        )}

        {!r.active && <span className="hero-paused">已暂停</span>}
      </div>

      {/* 详细信息 */}
      <dl className="detail-list">
        <div className="detail-item">
          <dt>日期</dt>
          <dd>{describeDate(r)}</dd>
        </div>
        <div className="detail-item">
          <dt>重复</dt>
          <dd>{describeRepeat(r.repeatType, r.repeatInterval)}</dd>
        </div>
        <div className="detail-item">
          <dt>提醒时间</dt>
          <dd>{r.timeOfDay}</dd>
        </div>
        {r.next?.lunarLabel && (
          <div className="detail-item">
            <dt>农历</dt>
            <dd>{r.next.lunarLabel}</dd>
          </div>
        )}
        {r.advanceMinutes.length > 0 && (
          <div className="detail-item">
            <dt>提前提醒</dt>
            <dd>{r.advanceMinutes.map(describeAdvance).join(' / ')}</dd>
          </div>
        )}
        {r.note && (
          <div className="detail-item detail-item-full">
            <dt>备注</dt>
            <dd className="detail-note">{r.note}</dd>
          </div>
        )}
      </dl>

      {/* 管理动作：显式按钮，不依赖左滑 */}
      <div className="detail-actions">
        <button className="btn btn-ghost" onClick={onToggleActive} disabled={busy}>
          {r.active ? '暂停提醒' : '恢复提醒'}
        </button>
        <button className="btn btn-danger" onClick={onDelete} disabled={busy}>
          删除
        </button>
      </div>
    </div>
  )
}

/** 把 ReminderDTO 变成编辑用的 payload 形状（详情页里不直接用，留给将来） */
export type { ReminderPayload }
export type DetailApiError = ApiError