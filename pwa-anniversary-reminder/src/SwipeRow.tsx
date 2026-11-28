import { useRef, useState } from 'react'

/**
 * 左滑露出操作按钮。
 *
 * 为什么手写而不用库：
 *   framer-motion / react-swipeable 都要 20KB+，而这里只需要
 *   「横向拖动 → 停在 0 或 -ACTION_WIDTH」这一件事。
 *
 * iOS 上的三个坑，都处理了：
 *   1. 纵向滚动和横向滑动会打架 → 首次移动时判断主导轴，
 *      纵向占优就放弃本次手势，交给浏览器滚动
 *   2. 松手时如果拖过一半就吸附到打开位，否则弹回 → 用 transition
 *   3. 打开时点击内容会误触 → 打开状态下内容区点击先关闭
 */

const ACTION_WIDTH = 82

interface Props {
  /** 内容区 */
  children: React.ReactNode
  /** 左滑后露出的按钮，宽度建议各 82px；有两个按钮就 164 */
  actions: React.ReactNode
  /** 已打开时点击内容区的回调（通常是关闭） */
  onContentTap?: () => void
}

export function SwipeRow({ children, actions, onContentTap }: Props) {
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)

  // 用 ref 存手势中间态，避免每次 pointermove 都触发重渲染
  const startX = useRef(0)
  const startY = useRef(0)
  const startOffset = useRef(0)
  const axis = useRef<'none' | 'x' | 'y'>('none')
  /**
   * 实时位移。必须与 offset 同步维护。
   *
   * 为什么不能直接在 pointerup 里读 offset state：
   *   pointermove 里 setOffset 触发的是异步渲染，pointerup 可能
   *   在 React 提交之前就触发（快速一甩时很常见），此时闭包里的
   *   offset 还是拖动前的值，会误判为「没拖动」而弹回。
   */
  const liveOffset = useRef(0)

  function applyOffset(v: number) {
    liveOffset.current = v
    setOffset(v)
  }

  const isOpen = offset < 0

  function onPointerDown(e: React.PointerEvent) {
    // 点在按钮上时不启动拖拽
    if ((e.target as HTMLElement).closest('.swipe-actions')) return
    startX.current = e.clientX
    startY.current = e.clientY
    startOffset.current = liveOffset.current
    axis.current = 'none'
  }

  function onPointerMove(e: React.PointerEvent) {
    if (e.buttons === 0 && axis.current === 'none') return

    const dx = e.clientX - startX.current
    const dy = e.clientY - startY.current

    // 首次移动决定主导轴：纵向就彻底放弃，让页面正常滚动
    if (axis.current === 'none') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
      axis.current = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      if (axis.current === 'x') {
        setDragging(true)
        // 抓住指针，手指滑出元素也能继续跟随
        e.currentTarget.setPointerCapture?.(e.pointerId)
      }
    }
    if (axis.current !== 'x') return

    let next = startOffset.current + dx
    // 只允许向左拉开，不允许向右拉出界
    if (next > 0) next = 0
    if (next < -ACTION_WIDTH) {
      // 超过按钮宽度后加阻尼，手感更「实」
      next = -ACTION_WIDTH + (next + ACTION_WIDTH) * 0.3
    }
    applyOffset(next)
  }

  function onPointerUp() {
    if (axis.current !== 'x') {
      axis.current = 'none'
      return
    }
    setDragging(false)
    // 拖过三分之一就吸附到打开位。读 ref 而不是 state，见 liveOffset 注释
    applyOffset(liveOffset.current < -ACTION_WIDTH / 3 ? -ACTION_WIDTH : 0)
    axis.current = 'none'
  }

  function close() {
    applyOffset(0)
  }

  return (
    <div className="swipe-row">
      <div
        className="swipe-actions"
        aria-hidden={!isOpen}
        style={{ width: ACTION_WIDTH }}
      >
        {actions}
      </div>

      <div
        className={`swipe-content ${dragging ? 'swipe-dragging' : ''}`}
        style={{ transform: `translateX(${offset}px)` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={() => {
          if (isOpen) {
            close()
            onContentTap?.()
          }
        }}
      >
        {children}
      </div>
    </div>
  )
}