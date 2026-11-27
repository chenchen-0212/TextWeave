import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import * as api from '../backend/api'

export type ThemeMode = 'light' | 'dark' | 'system'
type EffectiveTheme = 'light' | 'dark'

const FALLBACK_KEY = 'textweave.theme.fallback.v1'
let initialMode: ThemeMode = 'light'

function normalize(value: unknown): ThemeMode {
  return value === 'dark' || value === 'system' || value === 'light' ? value : 'light'
}

function prefersDark(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)
}

function effectiveOf(mode: ThemeMode): EffectiveTheme {
  return mode === 'dark' || (mode === 'system' && prefersDark()) ? 'dark' : 'light'
}

/**
 * 在 Vue 挂载前读取 Go 保存的 ui.json 并落一次 data-theme。
 *
 * 原生标题栏由 Go 的 OnStartup 同步处理，这里只负责 WebView 内容区，
 * 避免深色偏好先闪一下浅色。
 */
export async function applyInitialTheme(): Promise<void> {
  let mode: ThemeMode = 'light'
  const saved = await api.getUITheme()
  if (saved) {
    mode = normalize(saved)
  } else {
    try {
      mode = normalize(localStorage.getItem(FALLBACK_KEY))
    } catch {
      // localStorage 不可用时保持浅色
    }
  }
  initialMode = mode
  document.documentElement.dataset.theme = effectiveOf(mode)
}

export const useThemeStore = defineStore('theme', () => {
  const mode = ref<ThemeMode>(initialMode)
  const systemDark = ref(prefersDark())
  const effective = computed<EffectiveTheme>(() =>
    mode.value === 'system' ? (systemDark.value ? 'dark' : 'light') : mode.value,
  )

  watch(effective, (value) => {
    document.documentElement.dataset.theme = value
  }, { immediate: true })

  const media = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : null
  if (media) {
    media.addEventListener('change', (e) => {
      systemDark.value = e.matches
    })
  }

  async function setMode(next: ThemeMode): Promise<void> {
    mode.value = next
    // 前端直接走 UI 线程切 Wails 内部主题，Go 绑定再写 DWM 颜色并强制重绘。
    const runtime = (window as unknown as {
      runtime?: {
        WindowSetLightTheme?: () => void
        WindowSetDarkTheme?: () => void
        WindowSetSystemDefaultTheme?: () => void
      }
    }).runtime
    try {
      if (next === 'dark') runtime?.WindowSetDarkTheme?.()
      else if (next === 'system') runtime?.WindowSetSystemDefaultTheme?.()
      else runtime?.WindowSetLightTheme?.()
    } catch {
      // 纯浏览器开发态没有 runtime，交给 Go 绑定处理
    }
    try {
      localStorage.setItem(FALLBACK_KEY, next)
    } catch {
      // 仅作为 Go 绑定不可用时的兜底
    }
    await api.setUITheme(next)
  }

  return { mode, effective, setMode }
})
