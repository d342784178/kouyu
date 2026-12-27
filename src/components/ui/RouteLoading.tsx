import type { PageGlowVariant, RouteLoadingPreset } from '@/lib/route/visual'
import PageShell from './PageShell'

/**
 * 路由切换骨架：点击后立刻给出与目标页同色温、同布局的占位，消除「点了没反应」的真空期。
 *
 * 为什么是 L2 纯呈现件：骨架不决定去哪、不请求数据、不持有播放状态；
 * 路由 → glow / 形态 / 沉浸态的映射由 L0 契约 @/lib/route/visual 单一持有，
 * app/loading.tsx 只做薄适配。骨架与目标页 glow / 高度一旦漂移，
 * 等待结束的那一帧就会跳一下，用户感知到的反而是「更卡」。
 */

export interface RouteLoadingProps {
  glow?: PageGlowVariant
  preset?: RouteLoadingPreset
  label?: string
}

/** 页头占位：与 TopBar / StudyFlowHeader 的 44px 返回位 + 居中标题同尺寸 */
function HeaderBones() {
  return (
    <div className="relative z-[2] grid grid-cols-[44px_1fr_44px] items-center gap-2 px-4 pb-0.5 pt-2.5">
      <div className="h-9 w-9 animate-pulse rounded-full bg-chip" />
      <div className="flex animate-pulse flex-col items-center gap-1.5">
        <div className="h-2 w-16 rounded-full bg-chip" />
        <div className="h-4 w-32 rounded-full bg-chip" />
      </div>
      <div />
    </div>
  )
}

/** 纸面行占位：与 PaperList 的行高、圆角一致 */
function RowBones() {
  return (
    <div className="paper flex items-center gap-3 px-3.5 py-3">
      <div className="h-10 w-10 shrink-0 animate-pulse rounded-[14px] bg-chip" />
      <div className="flex min-w-0 flex-1 animate-pulse flex-col gap-2">
        <div className="h-3 w-3/5 rounded-full bg-chip" />
        <div className="h-2 w-4/5 rounded-full bg-chip" />
      </div>
    </div>
  )
}

function PresetBody({ preset }: { preset: RouteLoadingPreset }) {
  if (preset === 'topic') {
    return (
      <div className="px-5 pt-1.5">
        <div className="h-[240px] animate-pulse rounded-[24px] bg-chip shadow-paper" />
        <div className="mt-4 flex flex-col gap-2.5">
          <RowBones />
          <RowBones />
          <RowBones />
        </div>
      </div>
    )
  }

  if (preset === 'overview') {
    return (
      <div className="px-5 pb-7 pt-1.5">
        <div className="paper animate-pulse px-4 py-5">
          <div className="h-2.5 w-20 rounded-full bg-chip" />
          <div className="mt-3 h-6 w-2/3 rounded-full bg-chip" />
          <div className="mt-2.5 h-3 w-5/6 rounded-full bg-chip" />
          <div className="mt-5 flex gap-2">
            <div className="h-10 w-28 rounded-full bg-chip" />
            <div className="h-10 w-24 rounded-full bg-chip" />
          </div>
        </div>
        <div className="mt-4 h-3 w-24 rounded-full bg-chip" />
        <div className="mt-2.5 flex flex-col gap-2.5">
          <RowBones />
          <RowBones />
          <RowBones />
          <RowBones />
        </div>
      </div>
    )
  }

  return (
    <div className="px-5 pt-1.5">
      <div className="paper animate-pulse px-4 py-5">
        <div className="h-3 w-1/2 rounded-full bg-chip" />
        <div className="mt-3 h-3 w-4/5 rounded-full bg-chip" />
      </div>
      <div className="mt-3 flex flex-col gap-2.5">
        <RowBones />
        <RowBones />
      </div>
    </div>
  )
}

export default function RouteLoading({
  glow = 'g1',
  preset = 'generic',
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
          <HeaderBones />
          <div className="flex min-h-0 flex-1 flex-col gap-4 px-5 pt-3">
            <div className="h-16 w-4/5 animate-pulse rounded-[18px] rounded-bl-[6px] bg-chip" />
            <div className="ml-auto h-14 w-3/5 animate-pulse rounded-[18px] rounded-br-[6px] bg-chip" />
            <div className="h-20 w-4/5 animate-pulse rounded-[18px] rounded-bl-[6px] bg-chip" />
          </div>
          <div className="flex-none px-5 pb-4">
            <div className="h-12 w-full animate-pulse rounded-full bg-chip" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div role="status" aria-label={label}>
      <PageShell glow={glow}>
        <HeaderBones />
        <PresetBody preset={preset} />
      </PageShell>
    </div>
  )
}
