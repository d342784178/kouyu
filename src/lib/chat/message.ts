/**
 * 聊天消息的稳定身份。
 *
 * 第一性原理：React 列表的 key 表达的是"这一条是谁"，不是"这一条排第几"。
 * 用下标当 key，一旦插入/删除，第 N 条的身份会从"旧第 N 条"变成"新第 N 条"，
 * React 会复用它的 DOM 与组件状态——表现为译文串到别的气泡、动画乱播。
 * 所以消息在创建时就带上不可变的 id，列表、译文、播放态全部按 id 索引。
 */
let seq = 0

export function newMessageId(): string {
  seq += 1
  return 'm' + Date.now().toString(36) + '_' + seq.toString(36)
}
