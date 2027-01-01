import type { PageGlowVariant, RouteLoadingPreset } from '@/lib/route/visual'
import PageShell from './PageShell'

export interface RouteLoadingProps {
  glow?: PageGlowVariant
  preset?: RouteLoadingPreset
  label?: string
}

/**
 * 路由切换骨架：点击后立刻给出与目标页同色温、同高度、同版式的占位。
 *
 * 为什么是 L2 纯呈现件：骨架不决定去哪、不请求数据、不持有播放状态；
 * 路由 → glow / 形态 / 沉浸态的映射由 L0 契约 @/lib/route/visual 单一持有，
 * app/loading.tsx 只做薄适配。骨架与目标页的骨块几何也必须与真实页面同源：
 * 每套预设按目标页的真实容器（TopBar / PageHead / PaperList / .dock）逐项对齐，
 * 否则等待结束的那一帧就会跳布局，用户感知到的反而是「更卡」。
 */

/** 骨块：全站唯一的占位色与呼吸节奏，不另造 shimmer；气泡骨沿用纸白/桃色表面区分对话双方 */
function Bone({ className, tone = 'chip' }: { className: string; tone?: 'chip' | 'peach' | 'ink' }) {
  const base = className.includes('rounded-') ? '' : 'rounded-full '
  const fill = tone === 'ink' ? 'bg-ink/80' : tone === 'peach' ? 'bg-peach-tint' : 'bg-chip'
  return <div aria-hidden className={`animate-pulse ${fill} ${base}${className}`} />
}

/** TopBar 占位：与真实页头 44px 返回圆钮 + 眉标/衬线标题同尺寸 */
function TopBarBones() {
  return (
    <div className="relative z-[2] grid grid-cols-[44px_1fr_44px] items-center gap-2 px-4 pb-0.5 pt-2.5">
      <Bone className="h-11 w-11" />
      <div className="flex animate-pulse flex-col items-center gap-1">
        <Bone className="h-2.5 w-20" />
        <Bone className="h-[17px] w-32" />
      </div>
      <div />
    </div>
  )
}

/** PageHead 占位：索引页左对齐大标题（无返回钮），与真实 h-index/h-date 同高 */
function PageHeadBones() {
  return (
    <div className="relative px-5 pt-3.5">
      <Bone className="h-3 w-20" />
      <Bone className="mt-[6px] h-[34px] w-48" />
      <Bone className="mt-1.5 h-3 w-36" />
    </div>
  )
}

/** PaperList 的行占位：一整张连续纸面内用 1px 发丝线分隔，不画成多张独立卡 */
function ListRowBones({ rows = 3, numbered = false }: { rows?: number; numbered?: boolean }) {
  return (
    <div className="paper rows overflow-hidden">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className={
            numbered
              ? 'grid grid-cols-[22px_1fr_12px] items-start gap-[11px] px-3.5 py-[13px]'
              : 'grid grid-cols-[24px_1fr_12px] items-start gap-[9px] px-3.5 py-3'
          }
        >
          <Bone className={numbered ? 'h-3.5 w-3.5' : 'h-3.5 w-5'} />
          <div className="flex animate-pulse flex-col gap-[5px]">
            <Bone className="h-3.5 w-2/5" />
            <Bone className="h-2.5 w-11/12" />
            {numbered ? <Bone className="mt-0.5 h-[18px] w-28 rounded-[5px]" /> : null}
          </div>
          <Bone className="mt-0.5 h-2.5 w-2.5" />
        </div>
      ))}
    </div>
  )
}

/** SectionHead 占位：衬线标题 + 右侧读数 */
function SectionHeadBones({ tall = false }: { tall?: boolean }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <Bone className={tall ? 'h-[31px] w-28' : 'h-[24px] w-24'} />
      <Bone className="h-3 w-12" />
    </div>
  )
}

/** topic 预设：主题封面 hero（240px）+ 区段标题 + 场景发丝线列表 */
function TopicBody() {
  return (
    <div className="px-5 pt-1.5">
      <div className="relative h-[240px] overflow-hidden rounded-[24px] bg-chip shadow-paper">
        <div className="absolute inset-x-4 bottom-[15px] flex animate-pulse items-end justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <Bone className="h-2.5 w-32" />
            <Bone className="h-[30px] w-40" />
            <Bone className="h-2.5 w-24" />
          </div>
          <Bone className="h-[42px] w-24 rounded-[999px]" />
        </div>
      </div>
      <div className="mt-4">
        <SectionHeadBones />
        <ListRowBones rows={3} numbered />
      </div>
    </div>
  )
}

/** overview 预设：场景大纲 hero（24px 纸面 + 小封面 + 时间刻度 + 单 CTA）+ 学习路线 + 综合演练 */
function OverviewBody() {
  return (
    <div className="px-5 pb-7 pt-1.5">
      <div className="paper animate-pulse relative overflow-hidden rounded-paper-lg px-[15px] py-[15px] shadow-paper">
        <div className="relative z-[2] pr-[98px]">
          <div className="flex flex-wrap gap-1.5">
            <Bone className="h-6 w-16 rounded-[8px]" />
            <Bone className="h-6 w-12 rounded-[8px]" />
            <Bone className="h-6 w-16 rounded-[8px]" />
          </div>
          <Bone className="mt-[9px] h-[26px] w-32" />
          <Bone className="mt-[5px] h-3.5 w-full" />
          <Bone className="mt-1.5 h-2.5 w-20" />
        </div>
        <Bone className="absolute right-3.5 top-[15px] z-[3] h-[118px] w-[84px] rounded-[10px]" />
        <div className="relative z-[2] mt-3 flex flex-col gap-2">
          <Bone className="h-3 w-full" />
          <div className="flex justify-between">
            <Bone className="h-2.5 w-20" />
            <Bone className="h-2.5 w-14" />
          </div>
        </div>
        <Bone className="relative z-[2] mt-2.5 h-[42px] w-44 rounded-[999px]" />
      </div>
      <div className="mt-4">
        <SectionHeadBones tall />
        <ListRowBones rows={4} />
      </div>
      <div className="mt-3 paper animate-pulse px-3.5 py-3">
        <Bone className="h-3.5 w-24" />
        <Bone className="mt-1.5 h-2.5 w-52" />
      </div>
    </div>
  )
}

/** scene-list 预设：分类标题（17/650）+ 横向 248×158 主题封面轨，与 /scene 的 SectionHead size="sm" + TopicCard 同源 */
function SceneListBody() {
  return (
    <div className="mt-1">
      {[0, 1, 2, 3].map((section) => (
        <section key={section} className="pb-3.5">
          <div className="mb-2 mt-3 flex items-baseline justify-between gap-3 px-5 pb-2.5">
            <Bone className="h-6 w-24" />
            <Bone className="h-3.5 w-12" />
          </div>
          <div className="flex gap-3 overflow-x-auto px-4 pb-2 pt-0.5 scrollbar-hide">
            {[0, 1].map((card) => (
              <div
                key={card}
                className="relative h-[158px] w-[248px] shrink-0 overflow-hidden rounded-[18px] bg-cover-holder"
                style={{ boxShadow: '0 18px 32px -26px rgba(52,36,22,.62), inset 0 0 0 1px rgba(255,255,255,.18)' }}
              >
                <div className="absolute inset-x-[13px] bottom-[35px] right-[46px] flex animate-pulse flex-col gap-1.5">
                  <Bone className="h-4 w-28" />
                  <Bone className="h-4 w-20" />
                </div>
                <Bone className="absolute bottom-[11px] left-[13px] h-[18px] w-16 rounded-full" />
                <Bone className="absolute bottom-[10px] right-[10px] h-7 w-7" />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

/** index / topbar 预设：纸卡 + 发丝线列表，按页头形态区分 */
function CardListBody() {
  return (
    <div className="px-5 pt-1.5">
      <div className="paper animate-pulse px-4 py-5">
        <Bone className="h-3 w-1/2" />
        <Bone className="mt-3 h-3 w-4/5" />
      </div>
      <div className="mt-3">
        <ListRowBones rows={2} />
      </div>
    </div>
  )
}

/** 沉浸页（示范对话）气泡占位：纸白/桃色两种表面 + 7px 收角 + 说话人标签 */
function BubbleBones() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[14px] px-5 pt-1.5">
      <div className="flex flex-col items-start gap-1.5">
        <Bone className="h-2.5 w-6" />
        <Bone className="h-[74px] w-[84%] rounded-[18px] rounded-bl-[7px]" />
        <Bone className="h-6 w-6" />
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <Bone className="h-2.5 w-4" />
        <Bone className="h-[56px] w-[60%] rounded-[18px] rounded-br-[7px]" tone="peach" />
        <Bone className="h-6 w-6" />
      </div>
      <div className="flex flex-col items-start gap-1.5">
        <Bone className="h-2.5 w-6" />
        <Bone className="h-[82px] w-[84%] rounded-[18px] rounded-bl-[7px]" />
        <Bone className="h-6 w-6" />
      </div>
    </div>
  )
}

/** 沉浸页底栏：与真实 .dock.reader-dock 同几何（62px 玻璃胶囊 + 50px 墨色主按钮） */
function ImmersiveDockBones() {
  return (
    <div className="absolute inset-x-0 bottom-0 z-[5] flex items-center px-4 pb-[calc(var(--float-gap)+var(--bottom-nav-safe))] pt-2">
      <div className="dock reader-dock relative z-[1] w-full">
        <Bone className="h-[50px] flex-1" tone="ink" />
        <Bone className="h-[42px] w-[58px] rounded-[999px]" />
      </div>
    </div>
  )
}

export default function RouteLoading({
  glow = 'g1',
  preset = 'index',
  label = '页面加载中',
}: RouteLoadingProps) {
  // 沉浸页（学习流程、开放对话）不用 PageShell：真实页自己持有满屏高度容器与页内光层，
  // 骨架若套一层 min-h-screen，切换完成的那一帧会出现高度与底色的跳变。
  // glow 与目标页同源派生，不再硬编码某一档。
  if (preset === 'immersive') {
    return (
      <div
        role="status"
        aria-label={label}
        className="relative flex h-[calc(100dvh-var(--bottom-reserve))] flex-col overflow-hidden bg-[var(--canvas)]"
      >
        <div aria-hidden className={`pointer-events-none absolute inset-0 z-0 page-glow page-glow--${glow}`} />
        <div className="relative z-[1] mx-auto flex min-h-0 w-full max-w-[430px] flex-1 flex-col">
          <TopBarBones />
          <BubbleBones />
          <ImmersiveDockBones />
        </div>
      </div>
    )
  }

  const body =
    preset === 'scene-list'
      ? <SceneListBody />
      : preset === 'topic'
        ? <TopicBody />
        : preset === 'overview'
          ? <OverviewBody />
          : <CardListBody />

  return (
    <div role="status" aria-label={label}>
      <PageShell glow={glow}>
        {preset === 'index' || preset === 'scene-list' ? <PageHeadBones /> : <TopBarBones />}
        {body}
      </PageShell>
    </div>
  )
}
