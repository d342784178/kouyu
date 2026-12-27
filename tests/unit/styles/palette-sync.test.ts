/**
 * `tailwind.config.js` 的旧色阶与 `globals.css` 的 token 必须同值。
 *
 * 背景：全站还有约 280 处 `text-gray-*` / `bg-emerald-*` 这类改造前就在用的类名，
 * 它们靠 `tailwind.config.js` 重定向到 Dawn 调色板（见该文件顶部注释）。于是同一个颜色
 * 存在两个落点：`:root` 的 token 与 config 里的十六进制。两边一旦漂移，页面会
 * 一半是新纸色、一半是旧灰白——这种不一致最难发现，因为两处都「看起来对」。
 *
 * 这里钉住的不是"不许有旧名"，而是"两处必须同值"：允许过渡期共存，
 * 不允许它们各说各话。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const globals = readFileSync(path.join(root, 'src/styles/globals.css'), 'utf8')
const config = readFileSync(path.join(root, 'tailwind.config.js'), 'utf8')

/**
 * 从 :root 里取一个 token 的颜色，统一成 #RRGGBB 便于比较。
 *
 * token 有两种写法（见 globals.css 顶部注释）：`--x: #RRGGBB` 与
 * `--x-rgb: R G B` + `--x: rgb(var(--x-rgb))`。后者是为了让 Tailwind 生成
 * `bg-x/92` 这类透明度修饰——Tailwind v3 对 `var(--x)` 形式的颜色不会生成 `/NN`。
 * 所以这里两种都要认得：只要通道三元组与旧色阶同值，颜色就是同值。
 */
function token(name: string): string {
  const hex = new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(globals)
  if (hex) return hex[1].toUpperCase()
  const channels = new RegExp(`--${name}-rgb:\\s*(\\d{1,3})\\s+(\\d{1,3})\\s+(\\d{1,3})`).exec(globals)
  if (channels) {
    return (
      '#' +
      [channels[1], channels[2], channels[3]]
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    )
  }
  throw new Error(`globals.css 里找不到 --${name}（既没有 hex，也没有 -rgb 通道三元组）`)
}

/** 从 config 的某个色阶对象里取一步的值 */
function ramp(rampName: string, step: number | string): string {
  const start = config.indexOf(`const ${rampName} = {`)
  if (start < 0) throw new Error(`tailwind.config.js 里找不到 ${rampName}`)
  const body = config.slice(start, config.indexOf('}', start))
  const match = new RegExp(`\\b${step}:\\s*'(#[0-9A-Fa-f]{6})'`).exec(body)
  if (!match) throw new Error(`${rampName} 里找不到 ${step}`)
  return match[1].toUpperCase()
}

describe('旧色阶与 Dawn token 同值', () => {
  const pairs: [string, number, string][] = [
    ['neutral', 200, 'hairline'],
    ['neutral', 300, 'line-strong'],
    ['neutral', 400, 'tick'],
    ['neutral', 500, 'faint'],
    ['neutral', 600, 'muted'],
    ['neutral', 800, 'text-body'],
    ['neutral', 950, 'ink'],
    ['ember', 50, 'peach-tint'],
    ['ember', 100, 'peach-soft'],
    ['ember', 500, 'ember'],
    ['ember', 700, 'ember-ink'],
    ['moss', 50, 'ok-tint'],
    ['moss', 500, 'ok'],
    ['clay', 50, 'err-tint'],
    ['clay', 500, 'err'],
  ]

  it.each(pairs)('%s-%s 与 --%s 同值', (rampName, step, tokenName) => {
    expect(ramp(rampName, step)).toBe(token(tokenName))
  })

  it('white / black 也指向纸白与墨色', () => {
    const white = /white:\s*'(#[0-9A-Fa-f]{6})'/.exec(config)?.[1].toUpperCase()
    const black = /black:\s*'(#[0-9A-Fa-f]{6})'/.exec(config)?.[1].toUpperCase()
    expect(white).toBe(token('card'))
    expect(black).toBe(token('ink'))
  })
})
