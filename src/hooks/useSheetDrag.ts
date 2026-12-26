'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { shouldCloseSheetDrag } from '@/lib/sheet/drag'

/**
 * 底部抽屉下拉关闭手势（L1）。
 *
 * 为什么是 Hook 而不是某个抽屉里的内联代码：带抓手条的抽屉在 WordSheet、
 * 跟读面板、句子分析、回复意图分析四处出现，手感必须一致——
 * 位移跟手、只向下、松手按距离/速度判定、不过阈值回弹、关闭时从当前位置继续滑出。
 *
 * 边界：手势只挂在抓手区（touch-action:none 防止浏览器把竖直手势判成页面滚动），
 * 区域内的按钮（如关闭 X）不参与拖拽，避免「点关闭」被误判为 0px 拖动。
 */
export function useSheetDrag(onClose: () => void, open = true) {
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  const dragStartRef = useRef<{ y: number; at: number } | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
    if (!open) {
      dragStartRef.current = null
      setDragging(false)
      setDragY(0)
    }
  }, [onClose, open])

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    dragStartRef.current = { y: e.clientY, at: Date.now() }
    setDragging(true)
    // 捕获指针：手指滑出抓手条（几乎必然）后事件仍回到这里
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // 合成事件或不支持捕获的环境里退化为普通冒泡，不阻断拖拽
    }
  }

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const start = dragStartRef.current
    if (!start) return
    // 只跟手向下：抽屉没有更大的展开态，向上拖不让面板浮起来
    setDragY(Math.max(0, e.clientY - start.y))
  }

  const resetDrag = () => {
    dragStartRef.current = null
    setDragging(false)
    setDragY(0)
  }

  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    const start = dragStartRef.current
    if (!start) return
    dragStartRef.current = null
    setDragging(false)
    const dy = Math.max(0, e.clientY - start.y)
    const elapsed = Date.now() - start.at
    if (shouldCloseSheetDrag(dy, elapsed)) {
      // 走同一条关闭路径：从「已经拖下去的位置」继续滑出，不先弹回 0 再滑走
      onCloseRef.current()
      return
    }
    setDragY(0)
  }

  return {
    dragY,
    dragging,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      // 系统取消手势（OS 接管 / 浏览器中断）不是用户松手，只复位不关闭
      onPointerCancel: resetDrag,
    },
    /** touch-action:none 是拖拽能生效的前提：默认值会让浏览器把竖直手势判成滚动 */
    dragAreaStyle: { touchAction: 'none', userSelect: 'none' } as const,
  }
}
