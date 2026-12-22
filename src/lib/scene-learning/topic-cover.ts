/**
 * 主题封面解析（唯一真源）。
 *
 * 第一性原理：一个主题「有没有封面、用哪张图」是**数据属性**，不是某个页面的样式决定。
 * 之前这条兜底链只写在场景列表页里；主题详情页要显示同一张封面时只能再复制一遍，
 * 而复制出来的两份迟早会分叉（列表有图、详情无图，或详情换了图列表不动）。
 * 所以这里只回答一个问题：给我一个主题，返回一个一定能显示的图片地址。
 *
 * 顺序固定：数据库 `cover_image` → 按主题 id 的策展图 → 分类兜底图 → 默认图。
 * 任何一条数据都有图，新增主题 / 新增分类都不会掉回空图卡片。
 */

/** 按主题 id 的策展封面（本地静态资源，仓库内置，见 public/images/scene-topics/CREDITS.md）。 */
const TOPIC_COVERS: Record<string, string> = {
  'travel.airport': '/images/scene-topics/travel.airport.webp',
  'travel.hotel': '/images/scene-topics/travel.hotel.webp',
  'travel.customs': '/images/scene-topics/travel.customs.webp',
  'travel.attraction': '/images/scene-topics/travel.attraction.webp',
  'food.restaurant': '/images/scene-topics/food.restaurant.webp',
  'food.cafe': '/images/scene-topics/food.cafe.webp',
  'food.delivery': '/images/scene-topics/food.delivery.webp',
  'shop.instore': '/images/scene-topics/shop.instore.webp',
  'shop.online': '/images/scene-topics/shop.online.webp',
  'service.medical': '/images/scene-topics/service.medical.webp',
  'service.errands': '/images/scene-topics/service.errands.webp',
  'transit.city': '/images/scene-topics/transit.city.webp',
  'transit.longdistance': '/images/scene-topics/transit.longdistance.webp',
  'social.socializing': '/images/scene-topics/social.socializing.webp',
  'social.care': '/images/scene-topics/social.care.webp',
}

/** 分类兜底：某个分类下出现未策展的新主题时，至少给出同类的图，而不是无图。 */
const CATEGORY_FALLBACK_COVERS: Record<string, string> = {
  travel: '/images/scene-topics/travel.attraction.webp',
  food: '/images/scene-topics/food.restaurant.webp',
  shop: '/images/scene-topics/shop.instore.webp',
  service: '/images/scene-topics/service.errands.webp',
  transit: '/images/scene-topics/transit.city.webp',
  social: '/images/scene-topics/social.socializing.webp',
}

/** 连分类都不认识时的最后一张图（餐厅场景，最通用）。 */
export const DEFAULT_TOPIC_COVER = '/images/scene-topics/food.cafe.webp'

export interface TopicCoverSource {
  id: string
  category: string
  /** 数据库 `topics.cover_image`；空值时走策展图。 */
  coverImage?: string | null
}

export function resolveTopicCover(topic: TopicCoverSource): string {
  // 数据库里可能出现空白串（人工导入/清理留下的 ''、'  '）：空串与纯空白都当没有封面，
  // 否则会渲染成一张指向空地址的破图，而不是走策展图。
  const fromDb = topic.coverImage?.trim()
  return (
    fromDb ||
    TOPIC_COVERS[topic.id] ||
    CATEGORY_FALLBACK_COVERS[topic.category] ||
    DEFAULT_TOPIC_COVER
  )
}
