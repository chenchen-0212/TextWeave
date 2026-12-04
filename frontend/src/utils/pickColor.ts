/**
 * 屏幕吸管。
 *
 * 原生 <input type="color"> 弹窗的吸管和 EyeDropper API 在 WebView2 157+ 上
 * 都会被 msWebView2EnableMinimalWindow 特性吞掉（MicrosoftEdge/WebView2Feedback#5810），
 * 而 Wails v2 不暴露浏览器启动参数。改由 Go 侧用 Win32 读光标下的屏幕像素：
 * 左键确认，右键或 Esc 取消。
 */
import { PickScreenColor } from '../../wailsjs/go/main/App'
import { notify } from './toast'

/** 目前只有 Go 侧实现了 Win32 取色，其他平台先隐藏按钮 */
export function canPickScreenColor(): boolean {
  return typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
}

/** 进入取色模式；返回 #rrggbb，取消或失败返回 null。 */
export async function pickScreenColor(): Promise<string | null> {
  document.body.style.cursor = 'crosshair'
  try {
    notify('移动鼠标并单击取色，右键或 Esc 取消', 'info', 4000)
    const hex = await PickScreenColor()
    return /^#[0-9a-f]{6}$/i.test(hex ?? '') ? hex.toLowerCase() : null
  } catch (e) {
    notify(`屏幕取色失败：${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  } finally {
    document.body.style.cursor = ''
  }
}
