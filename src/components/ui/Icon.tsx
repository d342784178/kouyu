'use client'

import React from 'react'

/**
 * 全站线条图标：一份路径表 + 统一笔触。
 *
 * 第一性原理：改造前每个页面自带一份内联 SVG，同一个「右箭头」在 6 个文件里
 * 的 viewBox / strokeWidth / 端点样式各不相同，视觉上表现为粗细不一。图标是
 * 纯展示、无业务语义，所以只留一个组件 + 一份路径表；笔触按 Dawn 基线定在
 * 1.55（界面小图标更细，避免在暖纸底色上显得脏）。
 */

export type IconName =
  | 'chevron-right'
  | 'chevron-left'
  | 'chevron-down'
  | 'chevron-up'
  | 'arrow-right'
  | 'play'
  | 'pause'
  | 'stop'
  | 'search'
  | 'clock'
  | 'target'
  | 'mic'
  | 'keyboard'
  | 'phone'
  | 'trash'
  | 'speaker'
  | 'speaker-outline'
  | 'check'
  | 'close'
  | 'spark'
  | 'flame'
  | 'book'
  | 'home'
  | 'user'
  | 'compass'
  | 'cards'
  | 'bulb'
  | 'refresh'
  | 'repeat'
  | 'plus'
  | 'sliders'
  | 'filter'
  | 'bookmark'
  | 'translate'
  | 'chart'
  | 'alert'

const PATHS: Record<IconName, JSX.Element> = {
  'chevron-right': <path d="m9 18 6-6-6-6" />,
  // 与原型 #i-back 同一条路径
  'chevron-left': <path d="m14.4 5-7 7 7 7" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  'chevron-up': <path d="m18 15-6-6-6 6" />,
  'arrow-right': (
    <>
      <path d="M4 12h15" />
      <path d="m13 6 6 6-6 6" />
    </>
  ),
  // 与原型 #i-play 同一条路径（三角形，描边填充 none）
  play: <path d="M8 5.5 19 12 8 18.5z" />,
  pause: (
    <>
      <path d="M9 5v14" />
      <path d="M15 5v14" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V12l3 1.8" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3" />
    </>
  ),
  keyboard: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17.5 10h.01" />
      <path d="M9 14h6" />
    </>
  ),
  phone: (
    <path d="M6.5 3.5h2.2l1.6 4-1.9 1.4a10.5 10.5 0 0 0 6.2 6.2l1.4-1.9 4 1.6v2.2a2.4 2.4 0 0 1-2.6 2.4C11.9 19 5 12.1 4.1 6.1A2.4 2.4 0 0 1 6.5 3.5Z" />
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V5.2c0-.7.6-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7" />
      <path d="M6.5 7l.8 12.1c0 .8.7 1.4 1.5 1.4h6.4c.8 0 1.5-.6 1.5-1.4L17.5 7" />
      <path d="M10.5 11v6M13.5 11v6" />
    </>
  ),
  speaker: (
    <>
      {/* 与原型 #i-volume 一致：喇叭 + 两道声波 */}
      <path d="M4 9.5h3.4L12 5.6v12.8l-4.6-3.9H4z" />
      <path d="M15.4 9.2a4 4 0 0 1 0 5.6M18.1 6.6a7.6 7.6 0 0 1 0 10.8" />
    </>
  ),
  'speaker-outline': (
    <>
      <path d="M11 5 6.5 9H3v6h3.5L11 19V5Z" />
      <path d="M15.2 8.7a4.7 4.7 0 0 1 0 6.6" />
      <path d="M18.2 5.8a8.8 8.8 0 0 1 0 12.4" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  close: (
    <>
      <path d="m6 6 12 12" />
      <path d="m18 6-12 12" />
    </>
  ),
  spark: <path d="M12 3.5 13.6 9l5.4 1.6-5.4 1.6L12 17.5l-1.6-5.3L5 10.6 10.4 9 12 3.5Z" />,
  flame: (
    <path d="M12 3.5c3 3.4 5.5 5.7 5.5 9a5.5 5.5 0 0 1-11 0c0-1.7.8-3.2 2-4.6.4 1.4 1.2 2.2 2.2 2.4-.6-2.4-.3-4.5 1.3-6.8Z" />
  ),
  book: (
    <>
      <path d="M5 4.5h9a3 3 0 0 1 3 3v11H8a3 3 0 0 0-3 3Z" />
      <path d="M5 4.5v14" />
    </>
  ),
  home: (
    <>
      <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19Z" />
      <path d="M9.5 20.5V14h5v6.5" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m15.3 8.7-1.9 4.7-4.7 1.9 1.9-4.7Z" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v4.5" />
      <path d="M12 16h.01" />
    </>
  ),
  cards: (
    <>
      <rect x="3.5" y="8" width="13" height="11" rx="2.5" />
      <path d="M7.5 5h9a2.5 2.5 0 0 1 2.5 2.5v9" />
    </>
  ),
  // 原型 #i-filter：漏斗；#i-bookmark：书签。都按 symbol 的 path 原样搬过来
  filter: <path d="M3.5 5.5h17l-6.6 7.4V19l-3.8 1.6v-7.7z" />,
  bookmark: <path d="M6.5 4.5h11v16L12 16.7l-5.5 3.8z" />,
  bulb: (
    <>
      <path d="M9 17.5h6" />
      <path d="M10 20.5h4" />
      <path d="M8 12.5a4 4 0 1 1 8 0c0 1.6-1 2.6-1.5 3.5h-5c-.5-.9-1.5-1.9-1.5-3.5Z" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20 4v4.5h-4.5" />
    </>
  ),
  repeat: (
    <>
      <path d="m17 1 4 4-4 4" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <path d="m7 23-4-4 4-4" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 8h9M17 8h3" />
      <path d="M4 16h4M12 16h8" />
      <circle cx="15" cy="8" r="2" />
      <circle cx="10" cy="16" r="2" />
    </>
  ),
  translate: (
    <>
      <path d="M4 6h8" />
      <path d="M8 4.5V6c0 3.5-1.7 6.4-4 8" />
      <path d="M5 10.5c1.2 2 3 3.5 5 4.5" />
      <path d="M12.5 19.5 16 10l3.5 9.5" />
      <path d="M13.8 17h4.4" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20h16" />
      <path d="M7.5 20V12" />
      <path d="M12 20V7" />
      <path d="M16.5 20v-5" />
    </>
  ),
}

export interface IconProps {
  name: IconName
  /** 像素尺寸；字形按 24×24 设计，缩放不变形 */
  size?: number
  className?: string
  strokeWidth?: number
}

export default function Icon({ name, size = 20, className, strokeWidth = 1.55 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {PATHS[name]}
    </svg>
  )
}
