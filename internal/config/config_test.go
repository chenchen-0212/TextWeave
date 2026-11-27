package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestUIThemeRoundTrip(t *testing.T) {
	baseDir = t.TempDir()
	defer func() { baseDir = "" }()

	if got := LoadUITheme(); got != "light" {
		t.Fatalf("missing theme = %q, want light", got)
	}
	for _, tc := range []struct{ in, want string }{
		{"dark", "dark"},
		{"system", "system"},
		{"light", "light"},
		{"bogus", "light"},
	} {
		if err := SaveUITheme(tc.in); err != nil {
			t.Fatalf("SaveUITheme(%q): %v", tc.in, err)
		}
		if got := LoadUITheme(); got != tc.want {
			t.Fatalf("LoadUITheme after %q = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestCacheRoundTrip(t *testing.T) {
	baseDir = t.TempDir()
	defer func() { baseDir = "" }()

	// 文件不存在时返回空串而不是报错
	raw, err := ReadCache("history.json")
	if err != nil || raw != "" {
		t.Fatalf("ReadCache missing = %q, %v", raw, err)
	}

	if err := WriteCache("history.json", `[{"id":"his-1"}]`); err != nil {
		t.Fatalf("WriteCache: %v", err)
	}
	raw, err = ReadCache("history.json")
	if err != nil || raw != `[{"id":"his-1"}]` {
		t.Fatalf("ReadCache = %q, %v", raw, err)
	}
	// 原子写不应留下临时文件
	if _, err := os.Stat(filepath.Join(baseDir, "history.json.tmp")); !os.IsNotExist(err) {
		t.Fatalf("临时文件未清理: %v", err)
	}

	// 前端传入的路径片段被压平，不会写到数据目录之外
	if err := WriteCache("../escape.json", `[]`); err != nil {
		t.Fatalf("WriteCache escape: %v", err)
	}
	if _, err := os.Stat(filepath.Join(baseDir, "escape.json")); err != nil {
		t.Fatalf("未写到数据目录内: %v", err)
	}
}
