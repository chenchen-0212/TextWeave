package historydb

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func openTestStore(t *testing.T) (*Store, string) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "数据 目录 space")
	s, err := Open(dir)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s, dir
}

func idsOf(t *testing.T, raw string) []string {
	t.Helper()
	var list []map[string]any
	if err := json.Unmarshal([]byte(raw), &list); err != nil {
		t.Fatalf("List 返回的不是 JSON 数组: %v (%s)", err, raw)
	}
	out := make([]string, len(list))
	for i, m := range list {
		out[i], _ = m["id"].(string)
	}
	return out
}

func TestHistoryCRUDAndOrder(t *testing.T) {
	s, _ := openTestStore(t)

	raw, err := s.ListHistory()
	if err != nil || raw != "[]" {
		t.Fatalf("空表 ListHistory = %q, %v", raw, err)
	}

	for _, item := range []string{
		`{"id":"h1","ts":100,"text":"一"}`,
		`{"id":"h2","ts":200,"text":"二"}`,
		`{"id":"h3","ts":200,"text":"三"}`,
	} {
		if err := s.SaveHistoryEntry(item); err != nil {
			t.Fatalf("SaveHistoryEntry: %v", err)
		}
	}
	raw, _ = s.ListHistory()
	if got := strings.Join(idsOf(t, raw), ","); got != "h3,h2,h1" {
		t.Fatalf("排序 = %s, want h3,h2,h1", got)
	}

	// 原地更新（ts 不变）不应改变列表位置
	if err := s.SaveHistoryEntry(`{"id":"h2","ts":200,"text":"二改"}`); err != nil {
		t.Fatal(err)
	}
	raw, _ = s.ListHistory()
	if got := strings.Join(idsOf(t, raw), ","); got != "h3,h2,h1" || !strings.Contains(raw, "二改") {
		t.Fatalf("原地更新后 = %s", raw)
	}

	for _, bad := range []string{``, `not json`, `{"ts":1}`, `[1]`} {
		if err := s.SaveHistoryEntry(bad); err == nil {
			t.Fatalf("非法条目 %q 应被拒绝", bad)
		}
	}

	if err := s.DeleteHistory([]string{"h2", "h3"}); err != nil {
		t.Fatal(err)
	}
	raw, _ = s.ListHistory()
	if got := strings.Join(idsOf(t, raw), ","); got != "h1" {
		t.Fatalf("删除后 = %s, want h1", got)
	}

	if err := s.ClearHistory(); err != nil {
		t.Fatal(err)
	}
	raw, _ = s.ListHistory()
	if raw != "[]" {
		t.Fatalf("清空后 = %s, want []", raw)
	}
}

func TestHistoryMigrationFromJSON(t *testing.T) {
	s, dir := openTestStore(t)
	path := filepath.Join(dir, historyFile)
	legacy := `[{"id":"a","ts":1,"text":"旧A"},{"ts":2},{"id":"b","ts":2,"text":"旧B"}]`
	if err := os.WriteFile(path, []byte(legacy), 0o644); err != nil {
		t.Fatal(err)
	}

	raw, err := s.ListHistory()
	if err != nil {
		t.Fatalf("ListHistory: %v", err)
	}
	if got := strings.Join(idsOf(t, raw), ","); got != "b,a" {
		t.Fatalf("迁移结果 = %s, want b,a", got)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("原 history.json 应已改名，stat err=%v", err)
	}
	bak, err := os.ReadFile(path + ".migrated.bak")
	if err != nil || string(bak) != legacy {
		t.Fatalf("备份内容不一致: %q, %v", bak, err)
	}

	// 模拟用户降级回旧版又写了 history.json：再次启动应合并进库，且同 id 以文件为准
	_ = s.SaveHistoryEntry(`{"id":"db-only","ts":5}`)
	again := `[{"id":"c","ts":6},{"id":"a","ts":10,"text":"降级后改的A"}]`
	if err := os.WriteFile(path, []byte(again), 0o644); err != nil {
		t.Fatal(err)
	}
	raw, _ = s.ListHistory()
	want := "a,c,db-only,b"
	if got := strings.Join(idsOf(t, raw), ","); got != want {
		t.Fatalf("二次迁移结果 = %s, want %s", got, want)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("第二次 history.json 也应改名")
	}
	// 第二次备份不能覆盖第一次备份
	baks, _ := filepath.Glob(filepath.Join(dir, "history.json.migrated*.bak"))
	if len(baks) != 2 {
		t.Fatalf("备份文件数 = %d, want 2 (%v)", len(baks), baks)
	}

	// 损坏 JSON 不报错、不改名、不丢库里的数据
	broken := filepath.Join(dir, historyFile)
	_ = os.WriteFile(broken, []byte(`{bad json`), 0o644)
	if _, err := s.ListHistory(); err != nil {
		t.Fatalf("损坏 JSON 不应导致 ListHistory 报错: %v", err)
	}
	if _, err := os.Stat(broken); err != nil {
		t.Fatal("损坏文件不应被删除")
	}
}

func TestImportHistory(t *testing.T) {
	s, _ := openTestStore(t)
	if err := s.ImportHistory(`[{"id":"l1","ts":1},{"id":"l2","ts":2}]`); err != nil {
		t.Fatal(err)
	}
	if err := s.ImportHistory(`not json`); err == nil {
		t.Fatal("非数组 JSON 应报错")
	}
	raw, _ := s.ListHistory()
	if got := strings.Join(idsOf(t, raw), ","); got != "l2,l1" {
		t.Fatalf("ImportHistory 结果 = %s", got)
	}
}

func TestAILogsCRUDLimitAndMigration(t *testing.T) {
	s, dir := openTestStore(t)
	items := make([]string, 0, 35)
	for i := 1; i <= 35; i++ {
		items = append(items, fmt.Sprintf(`{"id":"log-%d","ts":%d,"kind":"image","prompt":"p%d"}`, i, i, i))
	}
	rawArr := "[" + strings.Join(items, ",") + "]"
	path := filepath.Join(dir, aiLogFile)
	if err := os.WriteFile(path, []byte(rawArr), 0o644); err != nil {
		t.Fatal(err)
	}

	raw, err := s.ListAILogs()
	if err != nil {
		t.Fatal(err)
	}
	ids := idsOf(t, raw)
	if len(ids) != AILogLimit || ids[0] != "log-35" || ids[len(ids)-1] != "log-6" {
		t.Fatalf("迁移裁剪结果异常: len=%d first=%s last=%s", len(ids), ids[0], ids[len(ids)-1])
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("ai-log.json 迁移后应改名")
	}

	// 新增一条应挤掉最旧的，保持 30 条
	if err := s.SaveAILog(`{"id":"log-new","ts":100,"kind":"image","prompt":"new"}`); err != nil {
		t.Fatal(err)
	}
	raw, _ = s.ListAILogs()
	ids = idsOf(t, raw)
	if len(ids) != AILogLimit || ids[0] != "log-new" {
		t.Fatalf("裁剪上限异常: len=%d first=%s", len(ids), ids[0])
	}

	// 更新中间一条日志（如编辑书评），ts 不变则位置不变
	if err := s.SaveAILog(`{"id":"log-20","ts":20,"kind":"forum","title":"改后"}`); err != nil {
		t.Fatal(err)
	}
	raw, _ = s.ListAILogs()
	ids = idsOf(t, raw)
	pos := 0
	for i, id := range ids {
		if id == "log-20" {
			pos = i
			break
		}
	}
	// ts 序列: log-new(100), log-35..log-21(35..21 共15条) => log-20 应在下标 16
	if pos != 16 || !strings.Contains(raw, "改后") {
		t.Fatalf("更新后位置 = %d, want 16", pos)
	}

	if err := s.DeleteAILog("log-new"); err != nil {
		t.Fatal(err)
	}
	if err := s.ClearAILogs(); err != nil {
		t.Fatal(err)
	}
	if raw, _ := s.ListAILogs(); raw != "[]" {
		t.Fatalf("清空后 AI 日志 = %s", raw)
	}
}
