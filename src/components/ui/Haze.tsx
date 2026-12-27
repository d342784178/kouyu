/**
 * 雾团：晨光之下的第二层柔光（三颗模糊彩色圆）。
 *
 * 为什么必须有它：只铺 `.page-glow` 渐变时，页面「干净但平」，底部尤其缺少原型
 * 那点薄荷绿。原型每个屏幕都是「渐变 + 雾团」两层叠加，这里把它收成三个固定变体，
 * 页面只报语义（首页 / 二级页 hero / 读屏），不写模糊半径与位置。
 */
export type HazeVariant = 'base' | 'home' | 'hero' | 'detail' | 'reader'

export function Haze({ variant }: { variant: HazeVariant }) {
  return (
    <div aria-hidden className={variant === 'base' ? 'haze' : `haze haze--${variant}`}>
      <i className="hp" />
      <i className="hm" />
      <i className="hn" />
    </div>
  )
}
