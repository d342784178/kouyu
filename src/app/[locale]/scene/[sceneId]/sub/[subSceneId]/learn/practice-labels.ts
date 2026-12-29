/**
 * 题型展示名：消息键在 learn.json 的 learn.practice.types 下，
 * 由调用方传入当前 locale 的翻译函数，未知题型回退为原始类型码。
 */
type PracticeTypeKey = 'types.LISTENING' | 'types.CONTROLLED_OUTPUT' | 'types.FREE_OUTPUT'

const PRACTICE_TYPE_KEYS: Record<string, PracticeTypeKey> = {
  LISTENING: 'types.LISTENING',
  CONTROLLED_OUTPUT: 'types.CONTROLLED_OUTPUT',
  FREE_OUTPUT: 'types.FREE_OUTPUT',
}

export function practiceTypeLabel(
  type: string,
  t: (key: PracticeTypeKey) => string,
): string {
  const key = PRACTICE_TYPE_KEYS[type]
  return key ? t(key) : type
}
