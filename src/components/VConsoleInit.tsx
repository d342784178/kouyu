'use client'

import { useEffect } from 'react'

/**
 * 调试面板（仅 NEXT_PUBLIC_ENABLE_VCONSOLE=true 时加载）。
 *
 * 为什么剔除 network 插件：vconsole 3.15.1 的 network 面板会给每个响应的
 * reader.read 打补丁做进度统计，而它写死了「每次 read 都有 value」：
 *
 *   r.read = () => i.apply(r).then(o => {
 *     var r = new Uint8Array(t.length + o.value.length)   // ← 这里
 *   })
 *
 * 流结束时那一次 read 返回 { done: true, value: undefined }（规范如此），
 * 于是 o.value.length 抛 TypeError。凡是读到底的流式响应（本项目的 SSE 对话、
 * 流式识别结果）都会被它打断，而堆栈里只有它压缩后的行号，看不出问题出在调试工具。
 *
 * 上游最新版仍是 3.15.1，没有可升级的修复。改平台 API（给 ReadableStreamDefaultReader
 * 打补丁）虽然能绕开，但那是把调试工具的 bug 转嫁成全局行为改动——
 * 正确做法是不启用这个插件：日志/元素/存储面板照常可用，只少了网络抓包。
 */
const DEFAULT_PLUGINS_WITHOUT_NETWORK = ['system', 'element', 'storage'] as const

export function VConsoleInit() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_ENABLE_VCONSOLE !== 'true') return
    import('vconsole').then((VConsole) => {
      new VConsole.default({ defaultPlugins: [...DEFAULT_PLUGINS_WITHOUT_NETWORK] })
    })
  }, [])

  return null
}
