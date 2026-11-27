// Package uitheme 负责把界面主题同步到原生窗口。
//
// 前端 CSS 只控制 WebView 内容区；exe 的标题栏由系统绘制，
// 必须在切换 Wails 窗口主题后主动触发非客户区重绘，否则要等窗口失焦/激活才会变色。
package uitheme

import (
	"context"
	"runtime"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Apply 切换原生窗口主题并立即刷新非客户区。
func Apply(ctx context.Context, mode string) {
	if ctx == nil {
		return
	}
	switch mode {
	case "dark":
		wailsruntime.WindowSetDarkTheme(ctx)
	case "system":
		wailsruntime.WindowSetSystemDefaultTheme(ctx)
	default:
		wailsruntime.WindowSetLightTheme(ctx)
	}
	if runtime.GOOS == "windows" {
		// Wails runtime 的主题切换是异步投递到 UI 线程的；
		// 等它应用完再写 DWM 颜色并强制重绘，避免被 CustomTheme 覆盖。
		time.AfterFunc(80*time.Millisecond, func() { refreshNativeWindow(mode) })
	}
}
