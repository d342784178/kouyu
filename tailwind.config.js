/** @type {import('tailwindcss').Config} */

/*
 * 颜色只从 `src/styles/globals.css` 的 :root token 来，这里是它们在 Tailwind 里的别名。
 * 页面写 `bg-card` / `text-ink` / `border-hairline`，不要写 `bg-[#FFFDFA]`：
 * 裸 hex 一旦散回页面，「换视觉要改 43 个文件」的旧问题就会重演。
 *
 * 这个文件同时承担第二件事：把**改造前就已经散在页面里的调色板名字**接进同一套语义。
 *   - primary / secondary / tertiary / success … 是旧语义名（48 处 text-primary、30 处 bg-primary…）；
 *   - gray / slate / zinc / neutral / stone 是「中性」，blue 是「链接与选中」，green 是「对」，
 *     red 是「错」，amber/orange 是「强调」，purple 是旧品牌的第二色。
 * 它们的**名字**在语义上是稳定的（gray-500 永远等于「次要文字」），所以重定向到 Dawn
 * token 是安全的、且一次覆盖全部页面；真正需要逐页改的是结构、字号与硬编码 hex。
 *
 * 这是一层过渡别名，不是新标准：迁移过的页面应直接写 dawn 语义名，旧名只减不增
 * （见 docs/02-development/dev-coding-standards-v1.0.md「颜色」一节）。
 */

// 「中性」只有一套暖灰阶：来自 Dawn 的 --faint/--muted/--hairline/--chip。
const neutral = {
  50: '#FBF9F6',
  100: '#F5F1EA',
  200: '#EBE6DF',
  300: '#DCD5CA',
  400: '#C9C2B8',
  500: '#ADA69C',
  600: '#857E75',
  700: '#5F5951',
  800: '#3A3631',
  900: '#26231F',
  950: '#1C1A17',
}

// 「强调」= 余烬橙系（Dawn 只有一个高亮色）
const ember = {
  50: '#FDEEE2',
  100: '#FBE3D0',
  200: '#F7CBA9',
  300: '#F3B183',
  400: '#F2955B',
  500: '#F07A3B',
  600: '#D9652B',
  700: '#B4552A',
  800: '#8F4321',
  900: '#6E341A',
  950: '#522713',
}

// 「对 / 完成」= 苔绿（Dawn 的结果色，饱和度远低于原来的 emerald）
const moss = {
  50: '#EAF2EC',
  100: '#DCE9E0',
  200: '#C6DBCC',
  300: '#A8C7B1',
  400: '#7FA98B',
  500: '#4F7A63',
  600: '#41664F',
  700: '#34523F',
  800: '#2A4233',
  900: '#22362A',
  950: '#1B2B21',
}

// 「错」= 陶土红
const clay = {
  50: '#FBEAE3',
  100: '#F6D9CC',
  200: '#EEC0AA',
  300: '#E2A085',
  400: '#CE7A5B',
  500: '#B4472A',
  600: '#9C3B22',
  700: '#7F301C',
  800: '#652616',
  900: '#4F1E12',
  950: '#3B160D',
}

// 旧品牌的第二色（蓝 / 靛 / 紫 / 品红）没有对应语义：一律收进墨色与暖灰，
// 让「选中 / 主行动」只剩墨色一档，而不是蓝、紫、靛各说一遍。
const inkRamp = {
  50: '#F1EEE9',
  100: '#E8E3DA',
  200: '#DCD5CA',
  300: '#C9C2B8',
  400: '#857E75',
  500: '#26231F',
  600: '#1C1A17',
  700: '#1C1A17',
  800: '#1C1A17',
  900: '#1C1A17',
  950: '#1C1A17',
}

module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // ---- Dawn 语义色 ----
        canvas: 'rgb(var(--canvas-rgb) / <alpha-value>)',
        card: 'rgb(var(--card-rgb) / <alpha-value>)',
        chip: 'rgb(var(--chip-rgb) / <alpha-value>)',
        hairline: 'rgb(var(--hairline-rgb) / <alpha-value>)',
        'line-strong': 'rgb(var(--line-strong-rgb) / <alpha-value>)',
        ink: 'rgb(var(--ink-rgb) / <alpha-value>)',
        body: 'rgb(var(--text-body-rgb) / <alpha-value>)',
        muted: 'rgb(var(--muted-rgb) / <alpha-value>)',
        faint: 'rgb(var(--faint-rgb) / <alpha-value>)',
        ember: 'rgb(var(--ember-rgb) / <alpha-value>)',
        'ember-ink': 'rgb(var(--ember-ink-rgb) / <alpha-value>)',
        'on-ink': 'rgb(var(--card-rgb) / <alpha-value>)',
        peach: 'rgb(var(--peach-soft-rgb) / <alpha-value>)',
        'cover-holder': 'rgb(var(--cover-holder-rgb) / <alpha-value>)',
        'peach-tint': 'rgb(var(--peach-tint-rgb) / <alpha-value>)',
        'haze-peach': 'rgb(var(--haze-peach-rgb) / <alpha-value>)',
        'haze-mist': 'rgb(var(--haze-mist-rgb) / <alpha-value>)',
        'haze-mint': 'rgb(var(--haze-mint-rgb) / <alpha-value>)',
        tick: 'rgb(var(--tick-rgb) / <alpha-value>)',
        'tick-read': 'rgb(var(--tick-read-rgb) / <alpha-value>)',
        ok: 'rgb(var(--ok-rgb) / <alpha-value>)',
        'ok-tint': 'rgb(var(--ok-tint-rgb) / <alpha-value>)',
        err: 'rgb(var(--err-rgb) / <alpha-value>)',
        'err-tint': 'rgb(var(--err-tint-rgb) / <alpha-value>)',

        // 全站只有一种「纸白」和一种「墨」：white/black 也指向它们，
        // 否则 bg-white 的卡片会在暖底上泛冷光。
        white: '#FFFDFA',
        black: '#1C1A17',

        // ---- 中性（gray/slate/zinc/neutral/stone 同义） ----
        gray: neutral,
        slate: neutral,
        zinc: neutral,
        neutral,
        stone: neutral,

        // ---- 结果与强调 ----
        green: moss,
        emerald: moss,
        teal: moss,
        red: clay,
        rose: clay,
        amber: ember,
        orange: ember,
        yellow: ember,

        // ---- 旧品牌色统一收进墨色 ----
        blue: inkRamp,
        indigo: inkRamp,
        purple: inkRamp,
        violet: inkRamp,
        fuchsia: inkRamp,
        pink: inkRamp,

        // ---- 旧语义名（已重定向，勿新增引用） ----
        primary: 'var(--ink)',
        'primary-light': 'var(--chip)',
        secondary: 'var(--muted)',
        tertiary: 'var(--ember)',
        'tertiary-light': 'var(--peach-soft)',
        success: 'var(--ok)',
        'success-light': 'var(--ok-tint)',
        danger: 'var(--err)',
        'danger-light': 'var(--err-tint)',
        warning: 'var(--ember-ink)',
        'warning-light': 'var(--peach-tint)',
        info: 'var(--haze-mist)',
        'text-primary': 'var(--ink)',
        'text-secondary': 'var(--muted)',
        'text-tertiary': 'var(--faint)',
        'bg-card': 'var(--card)',
        'bg-secondary': 'var(--canvas)',
        'border-light': 'var(--hairline)',
        'border-card': 'var(--hairline)',
      },
      fontFamily: {
        sans: ['var(--font-ui)'],
        display: ['var(--font-display)'],
      },
      boxShadow: {
        paper: 'var(--shadow-paper)',
        float: 'var(--shadow-float)',
        // 胶囊类主按钮的沉降感（--shadow-pill 早就在 globals 里，此前没接到 Tailwind 上，
        // 于是 shadow-pill 这个类名是死的——写了不报错、也不出效果）
        pill: 'var(--shadow-pill)',
        card: 'var(--shadow-paper)',
        'card-hover': 'var(--shadow-float)',
      },
      borderRadius: {
        paper: '20px',
        'paper-lg': '24px',
      },
    },
  },
  plugins: [],
}
