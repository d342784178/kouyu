/**
 * 路由视觉契约（L0 纯派生，唯一真源）。
 *
 * 第一性原理：「一个页面用哪一档晨光、是不是沉浸页、切换骨架长什么样」
 * 是路由的属性，不该由页面、外壳、骨架各自维护一份映射——三份映射必然漂移，
 * 于是切换那一帧就会跳色温或跳高度。这里把三件事收成一张表：
 *   1) PageShell 与各页自持光层从 glow 派生；
 *   2) AppShell 从 immersive 派生底部导航显隐与 --bottom-reserve；
 *   3) root loading.tsx / RouteLoading 从 glow + skeletonPreset 派生骨架。
 *
 * 本模块只做路径解析，不 import React / next / 组件（L0 边界）。
 */

export type PageGlowVariant = 'g1' | 'g2' | 'g3' | 'g4'
export type RouteLoadingPreset = 'index' | 'topbar' | 'scene-list' | 'topic' | 'overview' | 'immersive'

export interface RouteVisual {
  glow: PageGlowVariant
  /** 是否隐藏底部导航并让页面自持满屏高度（学习流程与开放对话） */
  immersive: boolean
  /** 路由切换骨架的形态预设 */
  skeletonPreset: RouteLoadingPreset
  skeletonLabel: string
}

/** 学习流程：导航整条隐藏的路由（与 --bottom-reserve 归零同源） */
const IMMERSIVE_ROUTES: RegExp[] = [
  // 场景大纲：学习流程的入口，页内自己给出「开始 / 继续」
  /^\/scene\/[^/]+\/overview(\/|$)/,
  // 环节正文：示范 / 精学 / 练习 / 对话 / 复盘
  /^\/scene\/[^/]+\/sub\/[^/]+(\/|$)/,
  // 开放对话：准备态 / 角色选择 / 通话
  /^\/scene\/[^/]+\/open-practice(\/|$)/,
  // 独立登录页：不显示底部导航，页面自持满屏高度
  /^\/login(\/|$)/,
  // 管理后台：PC 宽表、隐藏底部导航
  /^\/admin(\/|$)/,
]

/**
 * 路由 → 晨光变体。顺序即优先级：越具体的子路由越靠前。
 * 与原型色温档位一一对应：g1 晨桃 / g2 雾青 / g3 暮蓝 / g4 麦金。
 */
const GLOW_ROUTES: Array<[RegExp, PageGlowVariant]> = [
  [/^\/topic\/[^/]+(\/|$)/, 'g4'],
  [/^\/scene\/[^/]+\/overview(\/|$)/, 'g1'],
  [/^\/scene\/[^/]+\/sub\/[^/]+\/demo(\/|$)/, 'g2'],
  [/^\/scene\/[^/]+\/sub\/[^/]+\/learn(\/|$)/, 'g3'],
  [/^\/scene\/[^/]+\/sub\/[^/]+\/train(\/|$)/, 'g1'],
  [/^\/scene\/[^/]+\/sub\/[^/]+\/dialogue(\/|$)/, 'g2'],
  [/^\/scene\/[^/]+\/open-practice\/role-selection(\/|$)/, 'g3'],
  [/^\/scene\/[^/]+\/open-practice\/chat(\/|$)/, 'g4'],
  [/^\/scene\/[^/]+\/open-practice(\/|$)/, 'g3'],
  [/^\/(scene|phrase-library)\/?$/, 'g2'],
  [/^\/vocab-book\/?$/, 'g3'],
  [/^\/profile\/?$/, 'g4'],
  [/^\/login\/?$/, 'g1'],
  [/^\/admin(\/|$)/, 'g1'],
]

const PRESET_ROUTES: Array<[RegExp, RouteLoadingPreset, string]> = [
  [/^\/topic\/[^/]+(\/|$)/, 'topic', '主题详情加载中'],
  [/^\/scene\/[^/]+\/overview(\/|$)/, 'overview', '场景大纲加载中'],
  [/^\/scene\/[^/]+\/sub\/[^/]+\/demo(\/|$)/, 'immersive', '页面加载中'],
  [/^\/scene\/[^/]+\/(sub|open-practice)(\/|$)/, 'topbar', '页面加载中'],
  [/^\/phrase-(library|detail)(\/|$)/, 'topbar', '页面加载中'],
  [/^\/scene\/?$/, 'scene-list', '页面加载中'],
  [/^\/(phrase-library|vocab-book|profile)\/?$/, 'index', '页面加载中'],
  [/^\/admin(\/|$)/, 'overview', '页面加载中'],
]

export function resolveRouteVisual(pathname: string): RouteVisual {
  const immersive = IMMERSIVE_ROUTES.some((pattern) => pattern.test(pathname))
  const glow = GLOW_ROUTES.find(([pattern]) => pattern.test(pathname))?.[1] ?? 'g1'
  const preset = PRESET_ROUTES.find(([pattern]) => pattern.test(pathname))
  return {
    glow,
    immersive,
    skeletonPreset: preset?.[1] ?? 'index',
    skeletonLabel: preset?.[2] ?? '页面加载中',
  }
}
