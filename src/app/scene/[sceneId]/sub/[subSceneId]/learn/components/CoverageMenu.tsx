'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import type { DialogueRubricItem } from '@/types'

/**
 * 功能点覆盖清单（页头触发器 + 浮层清单）。
 *
 * 第一性原理：这张卡回答的是「还差什么」，而这个答案在多数轮次里并没有变。
 * 改造前它按块级元素排在消息区上方，占掉约 64px 屏幕高度反复陈述同一句不变的话，
 * 把消息区挤成一条缝——而页头右侧那一大片本来就是空的。
 *
 * 所以位置由「这块信息该跟谁并列」决定，而不是由「谁先渲染」决定：
 *   · 收起态只留一个触发器，落进页头右栏的空位，不额外占一行高度；
 *   · 展开态是浮层，覆盖在消息区之上，**不推挤任何东西**。
 *
 * 为什么不把展开做成页头内联展开：那会把页头撑高，消息区被向下推，
 * 用户刚读到的位置整体跳动——「看一眼还差什么」不该改变阅读位置。
 *
 * 为什么不加遮罩：看一眼就该回去说话。遮罩属于「要认真读」的语义
 * （见 UtteranceAnalysisSheet），这里用不上。点外部与 Esc 仍然关闭。
 *
 * 为什么用 portal 而不是把状态提到页面：这份账本（一次通过 / 提示后通过 / 依据）
 * 是第三阶段的业务状态，页头是四个阶段共用的框架。为了把触发器画进页头而把账本
 * 提升到页面，等于让框架反过来依赖某个阶段的数据；portal 正好表达
 * 「内容归我、位置归你」，两边都不必知道对方的存在。
 */
interface CoverageMenuProps {
  rubric: DialogueRubricItem[]
  coveredOnce: Set<string>
  coveredAfterHint: Set<string>
  evidence: Record<string, { evidence: string; turn: number }>
  /** 页头右栏空位的 DOM id。找不到目标时不渲染（例如单独复用本组件时）。 */
  slotId: string
}

export default function CoverageMenu({ rubric, coveredOnce, coveredAfterHint, evidence, slotId }: CoverageMenuProps) {
  const done = coveredOnce.size + coveredAfterHint.size
  const total = rubric.length
  const ratio = total === 0 ? 1 : done / total
  const [openId, setOpenId] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  /**
   * 目标节点只在挂载后查一次。SSR 阶段没有 document，直接渲染 portal 会抛错，
   * 所以必须先 null、挂载后再填。
   */
  const [target, setTarget] = useState<HTMLElement | null>(null)
  useEffect(() => { setTarget(document.getElementById(slotId)) }, [slotId])

  /**
   * 关闭条件用 document 级监听，而不是铺一层全屏透明层：
   * 透明层虽然看不见，但它会吃掉页面上的一次点击——用户点消息区以为在滚动或聚焦，
   * 实际只是把浮层关掉，动作丢失。监听只观察，不拦截。
   */
  useEffect(() => {
    if (!expanded) return
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setExpanded(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [expanded])

  if (!target) return null

  return createPortal(
    <div ref={rootRef} className="relative">
      {/*
        触发器要和左栏两行文字等高（约 34px），否则页头被它撑高，
        「挪上去省下的高度」又从页头还回去。h-7 = 28px，安全。
        进度条压在触发器内部底边，不额外占一行——这是它敢进页头的前提。
      */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-controls="coverage-drawer"
        aria-label={
          '本次目标，已覆盖 ' + done + ' / ' + total + '，' + (expanded ? '点击收起清单' : '点击展开清单')
        }
        className="relative inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--card)] pl-2.5 pr-1.5 text-[10.5px] font-medium text-[var(--muted)] active:bg-[var(--chip)]"
      >
        <span aria-hidden="true">目标</span>
        <span className="tabular-nums text-[var(--ember-ink)]">{done} / {total}</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--faint)"
          strokeWidth="2.5"
          aria-hidden="true"
          className={'transition-transform ' + (expanded ? 'rotate-180' : '')}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
        <span aria-hidden="true" className="absolute bottom-[3px] left-2.5 right-2.5 h-0.5 overflow-hidden rounded-full bg-[var(--hairline)]">
          <span className="block h-full rounded-full bg-[var(--ember)] transition-all" style={{ width: (ratio * 100).toFixed(1) + '%' }} />
        </span>
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id="coverage-drawer"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="absolute right-0 top-full mt-2 z-30 w-[264px] rounded-xl bg-[var(--card)] shadow-float border border-gray-100 overflow-hidden"
          >
            <div className="px-3.5 pt-3 pb-2 border-b border-gray-50">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-gray-700">本次目标</span>
                <span className="text-xs font-medium text-[var(--ember)] tabular-nums">{done} / {total}</span>
              </div>
              <p className="mt-0.5 text-[10px] text-gray-400">说出这些功能点就算达成，说法不限</p>
            </div>

            <div className="px-3.5 py-2 space-y-0.5 max-h-[52vh] overflow-y-auto">
              {rubric.map((item) => {
                const fluent = coveredOnce.has(item.id)
                const prompted = coveredAfterHint.has(item.id)
                const ev = evidence[item.id]
                const open = openId === item.id
                return (
                  <div key={item.id}>
                    <button
                      type="button"
                      onClick={() => { if (ev) setOpenId(open ? null : item.id) }}
                      className="w-full flex items-start gap-2 py-1 text-left"
                    >
                      <span className={'mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 text-[9px] ' + (fluent ? 'bg-green-100 text-green-600' : prompted ? 'bg-amber-100 text-amber-600' : 'bg-gray-100 text-gray-400')}>
                        {fluent ? '✓' : prompted ? '~' : ''}
                      </span>
                      <span className={'text-xs leading-snug flex-1 ' + (fluent || prompted ? 'text-gray-700' : 'text-gray-400')}>{item.goal}</span>
                      {ev && <span className="mt-0.5 text-[10px] text-gray-300 shrink-0">{open ? '收起' : '依据'}</span>}
                    </button>
                    {open && ev && (
                      <p className="ml-6 mb-1 text-[10px] leading-relaxed text-gray-400">第 {ev.turn} 轮：“{ev.evidence}”</p>
                    )}
                  </div>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    target,
  )
}
