/**
 * 权限/设备类错误统一转成可操作中文。
 *
 * 根因：error.name 是浏览器契约，error.message 是实现细节（多为英文），
 * 直接透出会变成用户看不懂的 "Permission denied" / "Not supported"。
 * 这里只做纯映射，便于单测；未知英文错误统一收敛，中文自定义错误保留上下文。
 */
export function describeCallError(error: Error): string {
  const name = error.name
  const message = error.message || ''
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /permission denied|not allowed/i.test(message)
  ) {
    return '麦克风权限被拒绝：请在浏览器地址栏的网站设置中允许麦克风访问，然后重新进入通话。'
  }
  if (name === 'NotFoundError' || /requested device not found|no audio input/i.test(message)) {
    return '未检测到麦克风：请连接麦克风或检查系统输入设备后重试。'
  }
  if (name === 'NotReadableError' || /could not start audio|device.*in use/i.test(message)) {
    return '麦克风被占用：请关闭其他正在使用麦克风的页面或应用后重试。'
  }
  if (name === 'NotSupportedError' || /not supported|not implemented/i.test(message)) {
    return '当前浏览器或环境不支持麦克风采集：请使用最新版浏览器并通过 HTTPS 访问，或改用打字继续练习。'
  }
  if (/[\u4e00-\u9fff]/.test(message)) return message
  return '语音通话启动失败：请检查浏览器麦克风权限与网络后重试，或改用打字继续练习。'
}
