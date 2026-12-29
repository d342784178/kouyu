import { getTrainData } from '@/lib/db/sub-scene-detail'
import TrainClient from './TrainClient'
import { DEFAULT_LOCALE, matchSupportedLocale, type AppLocale } from '@/i18n/locales'

export const dynamic = 'force-dynamic'

/**
 * 练习题页（`/train`，Server Component）：详情与题目在服务端并行取齐后随首屏下发，
 * 客户端不再串行请求两次 API。内部按题推进与后退守卫仍由 PracticeStage 负责。
 */
export default async function PracticePage({ params }: { params: { sceneId: string; subSceneId: string; locale?: string } }) {
  // The route lives under [locale]; training copy must be loaded in that same
  // locale before the questions are serialized into the client payload.
  const locale: AppLocale = matchSupportedLocale(params.locale) ?? DEFAULT_LOCALE
  const initial = await getTrainData(params.subSceneId, locale)
  return <TrainClient params={params} initial={initial} />
}
