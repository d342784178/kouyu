'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useRouter } from '@/i18n/navigation'
import { usePrefetchOnIntent } from '@/hooks/usePrefetchOnIntent'
import { motion } from 'framer-motion'
import TopBar from '@/components/ui/TopBar'
import PageShell from '@/components/ui/PageShell'
import PaperList from '@/components/ui/PaperList'
import Paper from '@/components/ui/Paper'
import InkPill from '@/components/ui/InkPill'
import SectionHead from '@/components/ui/SectionHead'
import Icon from '@/components/ui/Icon'
import { useDict } from '@/components/dict/dictionary-context'
import { resolveTopicCover } from '@/lib/scene-learning/topic-cover'

/**
 * 主题详情：一张封面 hero + 全部场景的路由表。
 *
 * 与改造前的差别是结构性的，不只是配色：
 * 1. 页头从「返回 + 面包屑」换成「返回 + 分类眉标 + 主题名」——面包屑在这个深度
 *    本来只有一个可点层级，占一行却没给出新信息。
 * 2. hero 从 268px 收成 240px，信息压到左下（英文名 / 主题名 / 场景数），
 *    「继续学习」变成右下角的玻璃胶囊：主行动只有一颗，且不占一行。改造前它是
 *    一条通栏按钮，把首屏的场景列表挤到折叠线以下。
 * 3. 场景列表从「一排白色卡片」收成一张纸面里的路由行：序号用衬线数字，
 *    行与行之间靠发丝线，不再每行都画一个圆角卡片。
 *
 * 继续学习只指向有子场景的节点（避免把用户带进「暂无内容」的概览）——这条判断
 * 是既有逻辑，原样保留。
 */

interface SceneItem { id: string; name: string; description: string; difficulty: string; order: number; subSceneCount: number }
interface TopicData {
  topic: { id: string; name: string; category: string; level: string | null; description: string | null; coverImage?: string | null }
  scenes: SceneItem[]
  nextSceneId: string | null
}

export default function TopicDetailClient({ data }: { data: TopicData; topicId: string }) { const __t = useAutoT();
  const router = useRouter()
  const { t } = useDict()
  const prefetchOnIntent = usePrefetchOnIntent()
  const { topic, scenes, nextSceneId } = data
  // 继续学习只指向有子场景的节点；避免主按钮把用户带到「暂无内容」的概览。
  const continueSceneId =
    nextSceneId && scenes.some((s) => s.id === nextSceneId && s.subSceneCount > 0)
      ? nextSceneId
      : scenes.find((s) => s.subSceneCount > 0)?.id ?? null
  const goScene = (id: string) => router.push('/scene/' + id + '/overview')
  const goBack = () => router.push('/scene')

  return (
    <PageShell>
      <TopBar
        onBack={goBack}
        kicker={t('scene-category', topic.category)}
        title={topic.name}
      />

      <div className="px-5 pt-1.5">
        {/*
          hero：封面是数据属性（与列表页共用 lib/scene-learning/topic-cover.ts 的兜底链），
          文字压在底部渐变压暗之上；右侧给玻璃胶囊留出固定宽度，标题再长也不会钻到按钮底下。
          topics.description 存的是英文名（DB 实测 15 个主题都有），它是该字段唯一的出口。
        */}
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative h-[240px] overflow-hidden rounded-[24px] bg-chip shadow-paper"
        >
          {/* 静态策展图，走原生 img：这些是仓库内置的固定资源，不需要 next/image 的按需优化 */}
          <img
            src={resolveTopicCover(topic)}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            style={{ filter: 'saturate(.94) sepia(.04)' }}
            data-topic-cover
          />
          {/* 原型是两层：一层自下而上的压暗，一层 150° 的余烬色薄雾。
              只有压暗层时封面偏冷，余烬层负责把暖调拉回来。 */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(to top, rgba(24,16,10,.88) 0%, rgba(24,16,10,.40) 46%, rgba(24,16,10,.10) 100%)',
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ background: 'linear-gradient(150deg, rgba(240,122,59,.12), rgba(240,122,59,0) 62%)' }}
          />
          <div className="absolute inset-x-4 bottom-[15px] pr-[104px] text-white [text-shadow:0_2px_16px_rgba(28,18,10,.36)]">
            {topic.description ? (
              <p className="text-[9.5px] uppercase tracking-[0.16em] opacity-86">{topic.description}</p>
            ) : null}
            <h1 className="serif mt-[5px] text-[26px] leading-[1.14] tracking-[-0.5px]">{topic.name}</h1>
            <p className="mt-[5px] text-[10.5px] opacity-86">
              {__t("a_3b6ef811b85a")}{scenes.length} {__t("a_ffb2a730f260")}{topic.level ? ` · ${topic.level}` : ''}
            </p>
          </div>
          {continueSceneId ? (
            <div className="absolute bottom-3.5 right-3.5">
              <InkPill
                size="sm"
                glass
                href={'/scene/' + continueSceneId + '/overview'}
              >
                {__t("a_c45adf1c7f0b")}<Icon name="arrow-right" size={13} />
              </InkPill>
            </div>
          ) : null}
        </motion.div>

        <SectionHead className="mt-4" title={__t("a_048b1ef61e49")} meta={__t("a_63dfd84bfe14", scenes.length)} />

        <PaperList>
          {scenes.map((s, i) => {
            const playable = s.subSceneCount > 0
            return (
              <motion.button
                key={s.id}
                type="button"
                disabled={!playable}
                {...(playable ? prefetchOnIntent('/scene/' + s.id + '/overview') : {})}
                aria-disabled={!playable}
                onClick={() => {
                  if (playable) goScene(s.id)
                }}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.04 }}
                className={
                  'grid w-full grid-cols-[22px_1fr_12px] items-start gap-[11px] px-3.5 py-[11px] text-left ' +
                  (playable ? '' : 'cursor-not-allowed opacity-60')
                }
              >
                <span className="serif num pt-px text-[14px] text-faint">{s.order}</span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold leading-[1.35] text-ink">
                    {s.name}
                  </span>
                  <span className="mt-[3px] line-clamp-2 block text-[10.5px] leading-[1.5] text-muted">
                    {s.description}
                  </span>
                  <span className="mt-[5px] flex flex-wrap gap-1">
                    {playable ? <span className="tag tag--ember">{__t("a_c45adf1c7f0b")}</span> : <span className="tag">{__t("a_f8c7765b2d8f")}</span>}
                    <span className="tag">{t('scene-difficulty', s.difficulty)}</span>
                    <span className="tag">{playable ? __t("a_57dc3ec5e32b", s.subSceneCount) : __t("a_8c4d505e5ac1")}</span>
                  </span>
                </span>
                <span className="pt-1 text-faint">
                  {playable ? <Icon name="chevron-right" size={11} /> : null}
                </span>
              </motion.button>
            )
          })}
        </PaperList>

        {scenes.length === 0 ? (
          <Paper pad="none" className="px-5 py-8 text-center">
            <p className="text-[13px] text-ink">{__t("a_d9ea684ffaf0")}</p>
            <p className="mt-1 text-[11px] text-muted">{__t("a_faace84308ed")}</p>
          </Paper>
        ) : null}
      </div>
    </PageShell>
  )
}
