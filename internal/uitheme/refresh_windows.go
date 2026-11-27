//go:build windows

package uitheme

import (
	"os"
	"syscall"
	"unsafe"
)

const (
	wmThemeChanged  = 0x031A
	wmNcActivate    = 0x0086
	smtoAbortIfHung = 0x0002
	swpNoSize       = 0x0001
	swpNoMove       = 0x0002
	swpNoZOrder     = 0x0004
	swpNoActivate   = 0x0010
	swpFrameChanged = 0x0020
	rdwInvalidate   = 0x0001
	rdwFrame        = 0x0100
	rdwUpdateNow    = 0x0004
	rdwAllChildren  = 0x0080

	dwmwaUseImmersiveDarkMode = 20
	dwmwaBorderColor          = 34
	dwmwaCaptionColor         = 35
	dwmwaTextColor            = 36
	dwmColorDefault           = 0xFFFFFFFF
)

var (
	dwmapi                  = syscall.NewLazyDLL("dwmapi.dll")
	user32                  = syscall.NewLazyDLL("user32.dll")
	procDwmSetWindowAttr    = dwmapi.NewProc("DwmSetWindowAttribute")
	procFindWindowW         = user32.NewProc("FindWindowW")
	procFindWindowExW       = user32.NewProc("FindWindowExW")
	procGetForegroundWindow = user32.NewProc("GetForegroundWindow")
	procEnumWindows         = user32.NewProc("EnumWindows")
	procIsWindowVisible     = user32.NewProc("IsWindowVisible")
	procGetWindowThreadPID  = user32.NewProc("GetWindowThreadProcessId")
	procSendMessageTimeoutW = user32.NewProc("SendMessageTimeoutW")
	procPostMessageW        = user32.NewProc("PostMessageW")
	procSetWindowPos        = user32.NewProc("SetWindowPos")
	procRedrawWindow        = user32.NewProc("RedrawWindow")
)

// mainWindowTitle 与 main.go 的 options.App.Title 保持一致。
const mainWindowTitle = "文织 TextWeave"

// refreshNativeWindow 直接写入 DWM 的标题栏颜色并强制重画非客户区。
func refreshNativeWindow(mode string) {
	hwnd := foregroundWindowIfApp()
	if hwnd == 0 {
		hwnd = findWindowByTitle()
	}
	if hwnd == 0 {
		hwnd = findMainWindow()
	}
	if hwnd == 0 {
		return
	}

	switch mode {
	case "dark":
		setDwmAttr(hwnd, dwmwaUseImmersiveDarkMode, 1)
		setDwmAttr(hwnd, dwmwaCaptionColor, 0x1F1F1F)
		setDwmAttr(hwnd, dwmwaTextColor, 0xD4D4D4)
		setDwmAttr(hwnd, dwmwaBorderColor, 0x3C3C3C)
	case "system":
		setDwmAttr(hwnd, dwmwaCaptionColor, dwmColorDefault)
		setDwmAttr(hwnd, dwmwaTextColor, dwmColorDefault)
		setDwmAttr(hwnd, dwmwaBorderColor, dwmColorDefault)
	default:
		setDwmAttr(hwnd, dwmwaUseImmersiveDarkMode, 0)
		setDwmAttr(hwnd, dwmwaCaptionColor, 0xFFFFFF)
		setDwmAttr(hwnd, dwmwaTextColor, 0x1F1F1F)
		setDwmAttr(hwnd, dwmwaBorderColor, 0xE5E5E5)
	}

	var result uintptr
	procSendMessageTimeoutW.Call(hwnd, wmThemeChanged, 0, 0, smtoAbortIfHung, 400, uintptr(unsafe.Pointer(&result)))
	// DWM 在非客户区重绘时仍可能沿用旧的激活态配色，模拟一次失焦/聚焦强制它重算。
	procPostMessageW.Call(hwnd, wmNcActivate, 0, 0)
	procPostMessageW.Call(hwnd, wmNcActivate, 1, 0)
	procSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, swpNoSize|swpNoMove|swpNoZOrder|swpNoActivate|swpFrameChanged)
	procRedrawWindow.Call(hwnd, 0, 0, rdwInvalidate|rdwFrame|rdwUpdateNow|rdwAllChildren)
}

func setDwmAttr(hwnd uintptr, attr uintptr, value uint32) {
	v := value
	procDwmSetWindowAttr.Call(hwnd, attr, uintptr(unsafe.Pointer(&v)), unsafe.Sizeof(v))
}

func foregroundWindowIfApp() uintptr {
	hwnd, _, _ := procGetForegroundWindow.Call()
	if hwnd == 0 {
		return 0
	}
	visible, _, _ := procIsWindowVisible.Call(hwnd)
	if visible == 0 {
		return 0
	}
	var pid uint32
	procGetWindowThreadPID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid != uint32(os.Getpid()) {
		return 0
	}
	return hwnd
}

func findWindowByTitle() uintptr {
	title := uintptr(unsafe.Pointer(syscall.StringToUTF16Ptr(mainWindowTitle)))
	var after uintptr
	for {
		hwnd, _, _ := procFindWindowExW.Call(0, after, 0, title)
		if hwnd == 0 {
			return 0
		}
		visible, _, _ := procIsWindowVisible.Call(hwnd)
		if visible != 0 {
			return hwnd
		}
		after = hwnd
	}
}

// findMainWindow 按进程 ID 找顶层可见窗口，作为标题匹配失败时的兜底。
func findMainWindow() uintptr {
	pid := uint32(os.Getpid())
	var found uintptr
	cb := syscall.NewCallback(func(h uintptr, _ uintptr) uintptr {
		visible, _, _ := procIsWindowVisible.Call(h)
		if visible == 0 {
			return 1
		}
		var wpid uint32
		procGetWindowThreadPID.Call(h, uintptr(unsafe.Pointer(&wpid)))
		if wpid == pid {
			found = h
			return 0
		}
		return 1
	})
	procEnumWindows.Call(cb, 0)
	return found
}
