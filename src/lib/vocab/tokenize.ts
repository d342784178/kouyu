/**
 * 英文句子分词器（L0：纯函数，无 React、无 window、无 IO）。
 *
 * 为什么不用 split(' ')：英文里词和标点、缩写、连字符是粘在一起的，
 * 直接切会得到 reservation? / I'd / don't / well-known 这种查库 0 命中的脏词，
 * 而且连续空格和换行会在拼接渲染时被吞掉。
 *
 * 唯一真源：渲染用的 tokens 一律由本模块按原句算一次（页面 useMemo 缓存），
 * 组件里不允许再切一遍——两处切法迟早不一致，表现是「对话页能点、场景学习点不了」。
 */

export type TokenType = 'word' | 'contraction' | 'hyphenated' | 'number' | 'punctuation' | 'space'

export interface Token {
  /** 原文切片（含标点）。渲染时用它，保证 tokens 拼回 === 原句 */
  raw: string
  /** 展示用词面（去标点、保留大小写） */
  surface: string
  /** 查词键（对齐 ECDICT.sw：去非字母数字转小写）。不可查时为 null */
  lookupKey: string | null
  /** 备选查词键（缩写/连字符的拆解形式），按优先级排列，首个命中即用 */
  fallbackKeys: string[]
  type: TokenType
  /** 原句 UTF-16 偏移，用于稳定 React key */
  start: number
  end: number
}

/**
 * 撇号的所有常见写法。项目真实语料里 U+2019（’）出现 3163 次、U+0027（'）1903 次——
 * 只认 ASCII 撇号会让近三分之一的缩写（What’s / I’m）被切成 "What" + "’" + "s"。
 */
const APOSTROPHES = new Set(["'", '\u2019', '\u2018', '\u00B4', '\u02BC', '\u2032', '`'])

/** 连字符的常见写法（U+2010..U+2015 这一串都是破折号/连字符变体） */
const HYPHENS = new Set(['-', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015'])

const LETTER = /[A-Za-z\u00C0-\u024F]/
const DIGIT = /[0-9]/

/**
 * 归一化键：去非字母数字、转小写。
 *
 * 必须与 ECDICT 的 sw 列完全同构，也必须与 prepare/vocab/scripts/import_vocab.py
 * 的 norm() 完全同构——三者只要有一处不同，分词器算出的 key 就查不到库里的行。
 */
export function normalizeKey(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * 常见缩写的展开形式（键是归一化后的缩写）。
 *
 * 用途只有一个：主键查不到时按展开的词逐个回退，让 don't → do 至少能给出释义，
 * 而不是一律「不在词库」。展开结果按原顺序保留，因为 "do" 比 "not" 更可能被查。
 */
const CONTRACTION_EXPANSIONS: Record<string, string[]> = {
  dont: ['do', 'not'],
  doesnt: ['does', 'not'],
  didnt: ['did', 'not'],
  isnt: ['is', 'not'],
  arent: ['are', 'not'],
  wasnt: ['was', 'not'],
  werent: ['were', 'not'],
  cant: ['can', 'not'],
  cannot: ['can', 'not'],
  couldnt: ['could', 'not'],
  wouldnt: ['would', 'not'],
  shouldnt: ['should', 'not'],
  mustnt: ['must', 'not'],
  neednt: ['need', 'not'],
  havent: ['have', 'not'],
  hasnt: ['has', 'not'],
  hadnt: ['had', 'not'],
  wont: ['will', 'not'],
  aint: ['is', 'not'],
  im: ['i', 'am'],
  ive: ['i', 'have'],
  ill: ['i', 'will'],
  id: ['i', 'would'],
  youre: ['you', 'are'],
  youve: ['you', 'have'],
  youll: ['you', 'will'],
  youd: ['you', 'would'],
  hes: ['he', 'is'],
  hesve: ['he', 'has'],
  hed: ['he', 'would'],
  shes: ['she', 'is'],
  shed: ['she', 'would'],
  its: ['it', 'is'],
  itll: ['it', 'will'],
  itd: ['it', 'would'],
  thats: ['that', 'is'],
  theres: ['there', 'is'],
  theyre: ['they', 'are'],
  theyve: ['they', 'have'],
  theyll: ['they', 'will'],
  theyd: ['they', 'would'],
  were: ['we', 'are'],
  weve: ['we', 'have'],
  well: ['we', 'will'],
  wed: ['we', 'would'],
  lets: ['let', 'us'],
  whats: ['what', 'is'],
  wheres: ['where', 'is'],
  whens: ['when', 'is'],
  whos: ['who', 'is'],
  hows: ['how', 'is'],
  heres: ['here', 'is'],
  therespl: ['there', 'is'],
  oclock: ['o', 'clock'],
}

function isLetter(ch: string | undefined): boolean {
  return ch !== undefined && ch.length === 1 && LETTER.test(ch)
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch.length === 1 && DIGIT.test(ch)
}

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch)
}

/** 连字符词拆成单词（well-known → ['well','known']），用于主键未命中时回退 */
function hyphenParts(raw: string): string[] {
  const parts: string[] = []
  let buf = ''
  for (const ch of raw) {
    if (HYPHENS.has(ch)) {
      if (buf) parts.push(buf)
      buf = ''
    } else {
      buf += ch
    }
  }
  if (buf) parts.push(buf)
  return parts.map(normalizeKey).filter(Boolean)
}

function contractionFallback(raw: string): string[] {
  const key = normalizeKey(raw)
  const expanded = CONTRACTION_EXPANSIONS[key]
  if (expanded) return expanded.map(normalizeKey).filter(Boolean)
  // 未收录的缩写：把撇号两侧当两个词（that'll → that, ll），ll 查不到也无害
  const parts = raw.split(/['\u2019\u2018\u00B4\u02BC\u2032`]/).map(normalizeKey).filter(Boolean)
  return parts.length > 1 ? parts : []
}

export function tokenize(sentence: string): Token[] {
  const tokens: Token[] = []
  const n = sentence.length
  let i = 0

  const push = (start: number, end: number, type: TokenType) => {
    const raw = sentence.slice(start, end)
    let lookupKey: string | null = null
    let fallbackKeys: string[] = []
    if (type === 'word') {
      lookupKey = normalizeKey(raw) || null
    } else if (type === 'contraction') {
      lookupKey = normalizeKey(raw) || null
      fallbackKeys = contractionFallback(raw)
    } else if (type === 'hyphenated') {
      lookupKey = normalizeKey(raw) || null
      fallbackKeys = hyphenParts(raw)
    }
    tokens.push({ raw, surface: raw, lookupKey, fallbackKeys, type, start, end })
  }

  while (i < n) {
    const c = sentence[i]

    if (isWhitespace(c)) {
      let j = i
      while (j < n && isWhitespace(sentence[j])) j++
      push(i, j, 'space')
      i = j
      continue
    }

    if (isLetter(c)) {
      let j = i
      let type: TokenType = 'word'
      while (j < n) {
        const ch = sentence[j]
        if (isLetter(ch)) {
          j++
          continue
        }
        // 撇号只有「前面已有字母且后面还是字母」才算词内（don't / Rosie's）；
        // 句末的 's 引号、开引号（'hood）都留给标点，避免把引号粘进词里
        if (APOSTROPHES.has(ch) && j > i && isLetter(sentence[j + 1])) {
          type = 'contraction'
          j++
          continue
        }
        if (HYPHENS.has(ch) && j > i && isLetter(sentence[j + 1])) {
          if (type !== 'contraction') type = 'hyphenated'
          j++
          continue
        }
        break
      }
      push(i, j, type)
      i = j
      continue
    }

    if (isDigit(c)) {
      let j = i
      while (j < n) {
        const ch = sentence[j]
        if (isDigit(ch)) {
          j++
          continue
        }
        // 小数点与千分位逗号只有夹在数字中间才算数（3.14 / 1,000）；
        // 句末句号（"5." ）留给标点
        if ((ch === '.' || ch === ',') && isDigit(sentence[j + 1]) && isDigit(sentence[j - 1])) {
          j++
          continue
        }
        break
      }
      push(i, j, 'number')
      i = j
      continue
    }

    push(i, i + 1, 'punctuation')
    i++
  }

  return tokens
}

export function isLookupable(token: Token): boolean {
  return token.lookupKey !== null
}
