'use client'

import { useEffect } from 'react'

/**
 * 全局音频互斥：任何媒体开始播放时，自动暂停其他正在播放的媒体。
 * 第一性原理：new Audio() 创建的元素不在 DOM 树，其 play 事件不会冒泡到 document，
 * 事件委托无效；只有拦截 HTMLMediaElement.prototype.play 才能覆盖所有音频/视频实例。
 */
export default function GlobalAudioController() {
  useEffect(() => {
    const originalPlay = HTMLMediaElement.prototype.play
    const active = new Set<HTMLMediaElement>()

    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      active.forEach((el) => {
        if (el !== this && !el.paused) el.pause()
      })
      active.add(this)
      let removed = false
      const remove = () => {
        if (removed) return
        removed = true
        active.delete(this)
        this.removeEventListener('ended', remove)
        this.removeEventListener('pause', remove)
      }
      this.addEventListener('ended', remove)
      this.addEventListener('pause', remove)
      return originalPlay.apply(this)
    }

    return () => {
      HTMLMediaElement.prototype.play = originalPlay
    }
  }, [])
  return null
}
