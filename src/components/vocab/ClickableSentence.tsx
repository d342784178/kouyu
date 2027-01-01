'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import type { Token } from '@/lib/vocab/tokenize'

export interface ClickableSentenceProps {
  /** L4 算好传入，组件不分词 */
  tokens: Token[]
  /** 当前选中的词 */
  activeKey: string | null
  /** 已在复习册的词（画下划线） */
  bookedKeys: Set<string>
  onWordClick: (token: Token) => void
}

/**
 * 句子渲染（L2 内部件，不对外导出——页面一律用 ClickableText）。
 *
 * 关键约束：容器必须保留 whitespace-pre-wrap。
 * 气泡正文原本靠它保留换行，改成 span/button 拼接后若不保留会吞掉段落格式，
 * 表现是「多段对话被压成一整段」。
 */
export function ClickableSentence({ tokens, activeKey, bookedKeys, onWordClick }: ClickableSentenceProps) { const __t = useAutoT();
  return (
    <span className="whitespace-pre-wrap" role="group">
      {tokens.map((token) => {
        if (token.lookupKey === null) {
          // 标点 / 空白 / 数字：原样保留，不做交互
          return <span key={token.start}>{token.raw}</span>
        }

        const active = activeKey === token.lookupKey
        const booked = bookedKeys.has(token.lookupKey)
        return (
          <button
            key={token.start}
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onWordClick(token)
            }}
            aria-label={__t("a_8c3a6d7fec3c", token.surface)}
            className={[
              'inline rounded-[3px] align-baseline transition-colors [font:inherit]',
              active ? 'text-[var(--ember)]' : '',
              'active:bg-[var(--chip)]',
            ].join(' ')}
            style={{
              textDecoration: booked ? 'underline' : undefined,
              textDecorationColor: booked ? 'rgba(52,211,153,.55)' : undefined,
              textDecorationThickness: booked ? '2px' : undefined,
              textUnderlineOffset: booked ? '3px' : undefined,
              boxShadow: active ? 'inset 0 -1px 0 var(--ember)' : undefined,
            }}
          >
            {token.raw}
          </button>
        )
      })}
    </span>
  )
}

export default ClickableSentence
