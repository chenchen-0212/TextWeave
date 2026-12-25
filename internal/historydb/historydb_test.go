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

func mustSave(t *testing.T, s *Store, entry map[string]any) HistorySummary {
	t.Helper()
	b, err := json.Marshal(entry)
	if err != nil {
		t.Fatal(err)
	}
	sum, err := s.SaveHistoryEntry(string(b))
	if err != nil || sum == nil {
		t.Fatalf("SaveHistoryEntry = %v, %v", sum, err)
	}
	return *sum
}

func TestHashParityWithJS(t *testing.T) {
	// 测试向量来自前端 config.ts 中的 hashSourceText 原函数运行结果
	cases := map[string]string{
		"":         "488bdcb81aee8d83-0",
		"你好🌟abc":   "83de7d85d5bd219b-7",
		"长文本内容测试。": "643ec0777c0c2dda-8",
	}
	for in, want := range cases {
		if got := hashSourceText(in); got != want {
			t.Errorf("hashSourceText(%q) = %s, want %s", in, got, want)
		}
	}
}

func TestSummaryAndGroupPagination(t *testing.T) {
	s, _ := openTestStore(t)

	// 作品 A：有 text + forum 两条；作品 B：chat；作品 C：qa；作品 D：text
	base := int64(1700000000000)
	mustSave(t, s, map[string]any{"id": "a-text", "ts": base + 1, "book": "作品A", "sourceText": "原文甲", "form": "text", "pages": 5, "sizeLabel": "3:4", "channel": "小红书"})
	mustSave(t, s, map[string]any{"id": "a-forum", "ts": base + 2, "book": "作品A", "sourceText": "原文甲", "form": "forum", "style": "委屈", "forum": map[string]any{"titles": []string{"A标题"}, "comments": []any{map[string]any{}, map[string]any{}}}})
	mustSave(t, s, map[string]any{"id": "b-chat", "ts": base + 3, "book": "作品B", "sourceHash": "hashB", "form": "chat", "style": "反转", "chat": map[string]any{"title": "B对话", "messages": []any{map[string]any{}}}})
	mustSave(t, s, map[string]any{"id": "c-qa", "ts": base + 4, "book": "作品C", "sourceHash": "hashC", "form": "qa", "qa": map[string]any{"title": "C问答", "body": "  12345  "}})

	// 第一页只取 2 个分组：应拿到作品C（ts=4）、作品B（ts=3）的完整组成员，不读 data
	p1, err := s.ListHistoryGroups(2, "")
	if err != nil {
		t.Fatal(err)
	}
	if !p1.HasMore || p1.Cursor == "" || len(p1.Items) != 2 {
		t.Fatalf("p1 分页参数异常: hasMore=%v items=%d", p1.HasMore, len(p1.Items))
	}
	if p1.Items[0].Title != "C问答" || p1.Items[0].ItemCount != 5 {
		t.Fatalf("qa 摘要字段不符: %+v", p1.Items[0])
	}
	if p1.Items[1].Title != "B对话" || p1.Items[1].ItemCount != 1 {
		t.Fatalf("chat 摘要字段不符: %+v", p1.Items[1])
	}

	// 第二页应包含作品A的两条快照（不拆组）
	p2, err := s.ListHistoryGroups(2, p1.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	if p2.HasMore || len(p2.Items) != 2 {
		t.Fatalf("p2 分页异常: hasMore=%v len=%d", p2.HasMore, len(p2.Items))
	}
	if p2.Items[0].Form != "forum" || p2.Items[0].Title != "A标题" || p2.Items[0].ItemCount != 2 {
		t.Fatalf("a-forum 摘要异常: %+v", p2.Items[0])
	}
	if p2.Items[1].Form != "text" || p2.Items[1].Pages != 5 || p2.Items[1].SizeLabel != "3:4" {
		t.Fatalf("a-text 摘要异常: %+v", p2.Items[1])
	}
	// 跨页没有重复 group_key
	seen := map[string]bool{}
	for _, it := range append(append([]HistorySummary{}, p1.Items...), p2.Items...) {
		seen[it.GroupKey] = true
	}
	if len(seen) != 3 {
		t.Fatalf("两页分组数 = %d, want 3 (C、B、A)", len(seen))
	}

	// 按 id 读完整详情（含未放进摘要列的字段）
	raw, err := s.GetHistoryEntry("a-forum")
	if err != nil || !strings.Contains(raw, `"titles":["A标题"]`) {
		t.Fatalf("GetHistoryEntry = %s, %v", raw, err)
	}
	if missing, err := s.GetHistoryEntry("nope"); err != nil || missing != "" {
		t.Fatalf("不存在的 id 应返回空串: %q, %v", missing, err)
	}
}

func TestLegacySchemaMigrationAndBackfill(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "legacy-db")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	// 手工建一个 0.9.4 时期只有 (id, ts, data) 的旧表并写入数据
	oldStore, err := openRawOldDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := oldStore.db.Exec(`INSERT INTO history(id, ts, data) VALUES(?,?,?)`,
		"old1", 12345, `{"id":"old1","ts":12345,"book":"旧书","form":"chat","chat":{"title":"旧对话","messages":[1,2,3]}}`); err != nil {
		t.Fatal(err)
	}
	_ = oldStore.db.Close()

	// 再次 Open 应自动 ALTER 加列并回填摘要
	s, err := Open(dir)
	if err != nil {
		t.Fatalf("二次 Open: %v", err)
	}
	defer s.Close()

	page, err := s.ListHistoryGroups(20, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 1 || page.Items[0].Title != "旧对话" || page.Items[0].ItemCount != 3 {
		t.Fatalf("旧表回填结果异常: %+v", page.Items)
	}
	if page.Items[0].SourceHash == "" || !strings.Contains(page.Items[0].GroupKey, "\u0000") {
		t.Fatalf("sourceHash/group_key 未生成: %+v", page.Items[0])
	}
	// 缺 sourceHash 时按 sourceText 自动算哈希，能与显式带相同 sourceHash 的记录归同组
	mustSave(t, s, map[string]any{"id": "auto-h", "ts": 12360, "book": "旧书", "sourceText": "正文A", "form": "text"})
	mustSave(t, s, map[string]any{"id": "exp-h", "ts": 12370, "book": "旧书", "sourceHash": hashSourceText("正文A"), "form": "forum"})
	p2, err := s.ListHistoryGroups(20, "")
	if err != nil {
		t.Fatal(err)
	}
	var ga, gb string
	for _, it := range p2.Items {
		if it.ID == "auto-h" {
			ga = it.GroupKey
		}
		if it.ID == "exp-h" {
			gb = it.GroupKey
		}
	}
	if ga == "" || ga != gb {
		t.Fatalf("自动哈希 group_key 不一致: %q vs %q", ga, gb)
	}
}

func openRawOldDB(dir string) (*Store, error) {
	// 先建只有旧列的库文件
	s, err := Open(dir)
	if err != nil {
		return nil, err
	}
	// 删掉重建成纯旧结构（利用新库已关闭索引后的状态）
	if _, err := s.db.Exec(`DROP TABLE history`); err != nil {
		_ = s.db.Close()
		return nil, err
	}
	_, err = s.db.Exec(`CREATE TABLE history (id TEXT PRIMARY KEY, ts INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL)`)
	if err != nil {
		_ = s.db.Close()
	}
	return s, err
}

func TestUpdateHistoryMaterialAndDeleteGroup(t *testing.T) {
	s, _ := openTestStore(t)
	base := int64(1700000000000)
	mustSave(t, s, map[string]any{"id": "g1", "ts": base, "book": "书", "sourceHash": "h1", "form": "forum", "style": "委屈", "forum": map[string]any{"titles": []string{"旧题"}, "comments": []any{map[string]any{}}}, "config": map[string]any{"keep": 1}})
	mustSave(t, s, map[string]any{"id": "g2", "ts": base + 10, "book": "书2", "sourceHash": "h2", "form": "chat", "style": "委屈", "chat": map[string]any{"title": "另一作品"}})

	key := "书\u0000h1"
	// 同组同形式不同 style 不匹配；先插入一条 style 匹配的
	mustSave(t, s, map[string]any{"id": "g3", "ts": base + 20, "book": "书", "sourceHash": "h1", "form": "forum", "style": "反转", "forum": map[string]any{"titles": []string{"反转题"}, "comments": []any{}}})

	sum, err := s.UpdateHistoryMaterial(key, "forum", "委屈", `{"titles":["新题"],"comments":[{"a":1},{"a":2},{"a":3}]}`)
	if err != nil || sum == nil {
		t.Fatalf("UpdateHistoryMaterial: %v, %v", sum, err)
	}
	if sum.Title != "新题" || sum.ItemCount != 3 || sum.ID != "g1" {
		t.Fatalf("更新后摘要错误: %+v", sum)
	}
	raw, _ := s.GetHistoryEntry("g1")
	if !strings.Contains(raw, `"keep":1`) || !strings.Contains(raw, "新题") {
		t.Fatalf("完整 data 未保留原字段或更新材料: %s", raw)
	}

	// 不存在的 style 返回 nil
	if none, err := s.UpdateHistoryMaterial(key, "forum", "不存在风格", `{}`); err != nil || none != nil {
		t.Fatalf("未匹配应返回 nil: %v, %v", none, err)
	}

	// 删除整个分组：只删该组所有快照（含未加载的），不影响其他组
	if err := s.DeleteHistoryGroup(key); err != nil {
		t.Fatal(err)
	}
	if r1, _ := s.GetHistoryEntry("g1"); r1 != "" {
		t.Fatal("g1 应已删除")
	}
	if r3, _ := s.GetHistoryEntry("g3"); r3 != "" {
		t.Fatal("同组 g3 也应被一并删除")
	}
	if r2, _ := s.GetHistoryEntry("g2"); r2 == "" {
		t.Fatal("其他组 g2 不应被删除")
	}
}

func TestGenerationReplaceAndExportDedup(t *testing.T) {
	s, _ := openTestStore(t)
	now := int64(1700000000000)
	// 同组同风格生成记录只保留最新一条
	mustSave(t, s, map[string]any{"id": "f1", "ts": now, "book": "书", "sourceHash": "h", "form": "forum", "style": "委屈", "forum": map[string]any{"titles": []string{"1"}}})
	mustSave(t, s, map[string]any{"id": "f2", "ts": now + 1000, "book": "书", "sourceHash": "h", "form": "forum", "style": "委屈", "forum": map[string]any{"titles": []string{"2"}}})
	if r, _ := s.GetHistoryEntry("f1"); r != "" {
		t.Fatal("同组同风格旧生成记录应被替换删除")
	}
	if r, _ := s.GetHistoryEntry("f2"); r == "" {
		t.Fatal("新生成记录应存在")
	}

	// 导出记录：1 分钟内 config/text/bg 完全相同则去重
	e1 := map[string]any{"id": "ex1", "ts": now, "book": "书", "outDir": "/out", "form": "text", "text": "正文", "bgPath": "/bg.png", "config": map[string]any{"a": 1, "b": 2}}
	e2 := map[string]any{"id": "ex2", "ts": now + 5000, "book": "书", "outDir": "/out", "form": "text", "text": "正文", "bgPath": "/bg.png", "config": map[string]any{"b": 2, "a": 1}}
	mustSave(t, s, e1)
	b2, _ := json.Marshal(e2)
	sum, err := s.SaveHistoryEntry(string(b2))
	if err != nil || sum != nil {
		t.Fatalf("1分钟内重复导出应返回 (nil, nil): %+v, %v", sum, err)
	}
	// 改配置后不再算重复
	e2["config"] = map[string]any{"a": 2}
	if _, err := mustSaveOK(s, e2); err != nil {
		t.Fatal(err)
	}
}

func mustSaveOK(s *Store, m map[string]any) (bool, error) {
	b, _ := json.Marshal(m)
	sum, err := s.SaveHistoryEntry(string(b))
	return sum != nil, err
}

func TestHistoryJSONMigrationAndLocalStorageImport(t *testing.T) {
	s, dir := openTestStore(t)
	path := filepath.Join(dir, historyFile)
	legacy := `[{"id":"a","ts":1,"book":"甲","form":"text"},{"ts":2},{"id":"b","ts":2,"book":"乙","sourceHash":"hb","form":"qa"}]`
	if err := os.WriteFile(path, []byte(legacy), 0o644); err != nil {
		t.Fatal(err)
	}

	page, err := s.ListHistoryGroups(10, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 2 {
		t.Fatalf("迁移后组内条目数 = %d, want 2", len(page.Items))
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("history.json 迁移后应改名")
	}
	if bak, err := os.ReadFile(path + ".migrated.bak"); err != nil || string(bak) != legacy {
		t.Fatalf("备份内容不一致: %q, %v", bak, err)
	}

	// localStorage 导入只补缺，不覆盖已有 id=a
	if err := s.ImportHistory(`[{"id":"a","ts":99,"text":"覆盖尝试"},{"id":"ls-only","ts":50,"book":"LS"}]`); err != nil {
		t.Fatal(err)
	}
	ra, _ := s.GetHistoryEntry("a")
	if !strings.Contains(ra, `"ts":1`) {
		t.Fatalf("ImportHistory 不应覆盖库内已有记录: %s", ra)
	}
	rl, _ := s.GetHistoryEntry("ls-only")
	if rl == "" {
		t.Fatal("localStorage 新记录应被导入")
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
	var idsList []map[string]any
	_ = json.Unmarshal([]byte(raw), &idsList)
	ids := make([]string, len(idsList))
	for i, m := range idsList {
		ids[i] = m["id"].(string)
	}
	if len(ids) != AILogLimit || ids[0] != "log-35" || ids[len(ids)-1] != "log-6" {
		t.Fatalf("迁移裁剪结果异常: len=%d first=%s last=%s", len(ids), ids[0], ids[len(ids)-1])
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("ai-log.json 迁移后应改名")
	}

	if err := s.SaveAILog(`{"id":"log-new","ts":100,"kind":"image","prompt":"new"}`); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveAILog(`{"id":"log-20","ts":20,"kind":"forum","title":"改后"}`); err != nil {
		t.Fatal(err)
	}
	raw, _ = s.ListAILogs()
	if !strings.Contains(raw, `"title":"改后"`) || strings.Contains(raw, `"id":"log-6"`) {
		t.Fatalf("AI 日志更新或裁剪异常")
	}
	_ = s.DeleteAILog("log-new")
	_ = s.ClearAILogs()
	if raw, _ := s.ListAILogs(); raw != "[]" {
		t.Fatalf("清空后 AI 日志 = %s", raw)
	}
}
