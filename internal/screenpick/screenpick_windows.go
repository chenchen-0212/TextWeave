//go:build windows

// Package screenpick 提供屏幕取色。
//
// 为什么要自己取：WebView2 157+ 的 msWebView2EnableMinimalWindow 会吞掉原生
// 颜色弹窗和 EyeDropper API 的取色界面（MicrosoftEdge/WebView2Feedback#5810），
// 而 Wails v2 不暴露浏览器启动参数，前端拿不到颜色。这里用全局鼠标钩子直接读
// 光标下的屏幕像素：左键确认，右键或 Esc 取消。
package screenpick

import (
	"fmt"
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

var (
	user32 = syscall.NewLazyDLL("user32.dll")
	gdi32  = syscall.NewLazyDLL("gdi32.dll")

	procSetWindowsHookEx    = user32.NewProc("SetWindowsHookExW")
	procUnhookWindowsHookEx = user32.NewProc("UnhookWindowsHookEx")
	procCallNextHookEx      = user32.NewProc("CallNextHookEx")
	procGetMessage          = user32.NewProc("GetMessageW")
	procPeekMessage         = user32.NewProc("PeekMessageW")
	procPostQuitMessage     = user32.NewProc("PostQuitMessage")
	procSetTimer            = user32.NewProc("SetTimer")
	procKillTimer           = user32.NewProc("KillTimer")
	procGetCursorPos        = user32.NewProc("GetCursorPos")
	procGetAsyncKeyState    = user32.NewProc("GetAsyncKeyState")
	procGetDC               = user32.NewProc("GetDC")
	procReleaseDC           = user32.NewProc("ReleaseDC")
	procGetPixel            = gdi32.NewProc("GetPixel")
)

const (
	whMouseLL     = 14
	wmLButtonDown = 0x0201
	wmRButtonDown = 0x0204
	wmTimer       = 0x0113
	vkEscape      = 0x1B
	// 无人操作时的兜底，避免钩子一直挂着吞鼠标
	pickTimeoutMS = 60_000
)

type point struct{ x, y int32 }

// MSG 的 x64 布局；只读 message 字段，其余字段仅占位
type msg struct {
	hwnd    uintptr
	message uint32
	_       uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      point
}

var (
	// 同一时刻只允许一个取色流程
	pickMu sync.Mutex
	// 钩子回调与取色线程分属不同 goroutine，读写结果需要加锁
	stateMu  sync.Mutex
	picked   string
	finished bool
	hook     uintptr
)

// Pick 等待用户点击屏幕取色。返回空串表示取消或超时。
func Pick() (string, error) {
	pickMu.Lock()
	defer pickMu.Unlock()

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	stateMu.Lock()
	picked = ""
	finished = false
	stateMu.Unlock()

	h, _, err := procSetWindowsHookEx.Call(whMouseLL, syscall.NewCallback(mouseProc), 0, 0)
	if h == 0 {
		return "", fmt.Errorf("安装鼠标钩子失败：%v", err)
	}
	hook = h
	defer func() {
		procUnhookWindowsHookEx.Call(hook)
		hook = 0
	}()

	var m msg
	// 先取一次消息但不移出队列，确保线程已有消息队列，SetTimer 才会生效
	procPeekMessage.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0, 0)

	timer, _, _ := procSetTimer.Call(0, 0, pickTimeoutMS, 0)
	if timer != 0 {
		defer procKillTimer.Call(0, timer)
	}

	for {
		r, _, _ := procGetMessage.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 || m.message == wmTimer {
			break
		}
	}
	return getPicked(), nil
}

func mouseProc(nCode int32, wParam, lParam uintptr) uintptr {
	if nCode < 0 || isFinished() {
		return callNext(nCode, wParam, lParam)
	}

	// 没有键盘钩子，靠鼠标事件轮询 Esc；按下即取消
	if keyDown(vkEscape) {
		finish("")
		return 1
	}

	switch wParam {
	case wmLButtonDown:
		finish(pixelAtCursor())
		return 1 // 吞掉这次点击，避免误触下面的窗口
	case wmRButtonDown:
		finish("")
		return 1
	}

	return callNext(nCode, wParam, lParam)
}

func callNext(nCode int32, wParam, lParam uintptr) uintptr {
	r, _, _ := procCallNextHookEx.Call(hook, uintptr(nCode), wParam, lParam)
	return r
}

// finish 只接受第一次结果，并通知消息循环退出。
func finish(hex string) {
	stateMu.Lock()
	if finished {
		stateMu.Unlock()
		return
	}
	picked = hex
	finished = true
	stateMu.Unlock()
	procPostQuitMessage.Call(0)
}

func isFinished() bool {
	stateMu.Lock()
	defer stateMu.Unlock()
	return finished
}

func keyDown(vk uintptr) bool {
	r, _, _ := procGetAsyncKeyState.Call(vk)
	return int16(r) < 0
}

// pixelAtCursor 读取光标处的屏幕像素，返回 #rrggbb；失败返回空串。
func pixelAtCursor() string {
	var p point
	if r, _, _ := procGetCursorPos.Call(uintptr(unsafe.Pointer(&p))); r == 0 {
		return ""
	}
	hdc, _, _ := procGetDC.Call(0)
	if hdc == 0 {
		return ""
	}
	defer procReleaseDC.Call(0, hdc)

	c, _, _ := procGetPixel.Call(hdc, uintptr(p.x), uintptr(p.y))
	if uint32(c) == 0xFFFFFFFF { // CLR_INVALID
		return ""
	}
	return hexOfColorRef(uint32(c))
}

// hexOfColorRef 把 COLORREF（0x00BBGGRR）转成 #rrggbb。
func hexOfColorRef(c uint32) string {
	return fmt.Sprintf("#%02x%02x%02x", byte(c), byte(c>>8), byte(c>>16))
}

func getPicked() string {
	stateMu.Lock()
	defer stateMu.Unlock()
	return picked
}
