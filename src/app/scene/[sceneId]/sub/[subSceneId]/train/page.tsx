import { getTrainData } from '@/lib/db/sub-scene-detail'
import TrainClient from './TrainClient'

export const dynamic = 'force-dynamic'

/**
 * 练习题页（`/train`，Server Component）：详情与题目在服务端并行取齐后随首屏下发，
 * 客户端不再串行请求两次 API。内部按题推进与后退守卫仍由 PracticeStage 负责。
 */
export default async function PracticePage({ params }: { params: { sceneId: string; subSceneId: string } }) {
  const initial = await getTrainData(params.subSceneId)
  return <TrainClient params={params} initial={initial} />
}
