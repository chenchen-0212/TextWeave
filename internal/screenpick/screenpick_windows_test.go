//go:build windows

package screenpick

import (
	"testing"
	"unsafe"
)

// 钩子里用 unsafe 直接读 GetMessage 写入的 MSG，布局一旦不对就会静默取错字段。
func TestMsgLayout(t *testing.T) {
	var m msg
	if got := unsafe.Sizeof(m); got != 48 {
		t.Fatalf("MSG 大小 = %d，期望 48", got)
	}
	if got := unsafe.Offsetof(m.message); got != 8 {
		t.Fatalf("message 偏移 = %d，期望 8", got)
	}
	if got := unsafe.Offsetof(m.pt); got != 36 {
		t.Fatalf("pt 偏移 = %d，期望 36", got)
	}
}

func TestHexOfColorRef(t *testing.T) {
	cases := map[uint32]string{
		0x00112233: "#332211", // COLORREF = 0x00BBGGRR
		0x00000000: "#000000",
		0x00FFFFFF: "#ffffff",
	}
	for in, want := range cases {
		if got := hexOfColorRef(in); got != want {
			t.Fatalf("hexOfColorRef(%#x) = %q，期望 %q", in, got, want)
		}
	}
}
