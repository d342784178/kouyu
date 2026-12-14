/**
 * 练习题 → 本节词汇的回链（设计 7.3「学练衔接」）。
 *
 * 只做一件事：从题面里找出当前环节词表里的词，让学习页看过的词在练习页再次出现。
 * 不做词形还原、不做同义扩展——猜错的回链比没有更糟。
 */

export interface VocabularyHint {
  word: string
  meaning: string
}

export function findVocabularyHints(
  textParts: (string | null | undefined)[],
  vocabulary: VocabularyHint[]
): VocabularyHint[] {
  const haystack = textParts.filter((part): part is string => Boolean(part)).join(' ')
  if (!haystack) return []
  const seen = new Set<string>()
  const hits: VocabularyHint[] = []
  for (const item of vocabulary) {
    const word = item.word?.trim()
    if (!word || seen.has(word)) continue
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = /\s/.test(word)
      ? new RegExp(escaped, 'i')
      : new RegExp('\\b' + escaped + '\\b', 'i')
    if (pattern.test(haystack)) {
      seen.add(word)
      hits.push(item)
    }
  }
  return hits
}
