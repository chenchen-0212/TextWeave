//go:build !windows

package uitheme

// macOS / Linux 的原生标题栏由 Wails runtime 直接切换，无需额外重绘。
func refreshNativeWindow(_ string) {}
