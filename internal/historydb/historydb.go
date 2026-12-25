// Package historydb 用 SQLite 持久化历史快照与 AI 生成日志。
//
// 历史记录完整快照存于 data（仅复现/回写时读取），列表与分组只查轻量摘要列，
// 避免 26 MB 级历史在启动时全量读出、跨进程传输并在主线程解析。
package historydb

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	_ "modernc.org/sqlite"
)

const (
	dbFileName  = "textweave.db"
	historyFile = "history.json"
	aiLogFile   = "ai-log.json"
	// AILogLimit AI 日志最多保留条数，与旧版 ai-log.json 的上限一致。
	AILogLimit = 30

	historyTextLimit = 20000
	summaryBatchSize = 200

	summarySelectCols = `id, ts, group_key, source_hash, form, style, book, channel, title, pages, size_label, item_count, out_dir`
)

// Store 封装一个配置目录下的 SQLite 数据库。
type Store struct {
	dir         string
	db          *sql.DB
	mu          sync.Mutex
	migrateOnce sync.Once
	migrateErr  error
}

// HistorySummary 是历史列表/分组展示所需的全部轻字段，不含 config、正文与材料详情。
type HistorySummary struct {
	ID         string `json:"id"`
	Ts         int64  `json:"ts"`
	GroupKey   string `json:"groupKey"`
	SourceHash string `json:"sourceHash"`
	Form       string `json:"form"`
	Style      string `json:"style"`
	Book       string `json:"book"`
	Channel    string `json:"channel"`
	Title      string `json:"title"`
	Pages      int    `json:"pages"`
	SizeLabel  string `json:"sizeLabel"`
	ItemCount  int    `json:"itemCount"`
	OutDir     string `json:"outDir"`
}

// HistoryGroupPage 一页「按分组分页」的结果：items 覆盖本页每个分组的全部快照。
type HistoryGroupPage struct {
	Items   []HistorySummary `json:"items"`
	Cursor  string           `json:"cursor"`
	HasMore bool             `json:"hasMore"`
}

// Open 打开（不存在则创建）目录下的 textweave.db，并完成旧表列补齐与分批回填。
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("创建数据目录失败: %w", err)
	}
	u := &url.URL{
		Scheme: "file",
		Opaque: filepath.ToSlash(filepath.Join(dir, dbFileName)),
		RawQuery: url.Values{
			"_pragma": {"busy_timeout(5000)", "journal_mode(WAL)", "synchronous(NORMAL)"},
		}.Encode(),
	}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, fmt.Errorf("打开 SQLite 失败: %w", err)
	}
	// 单连接足够桌面单进程读写，同时避免 WAL 下多连接写冲突。
	db.SetMaxOpenConns(1)

	s := &Store{dir: dir, db: db}
	if err := s.initSchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := s.backfillSummaries(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

// summaryColumns 历史表新增的摘要列定义，用于已有库的 ALTER TABLE 补齐。
var summaryColumns = []string{
	`group_key TEXT NOT NULL DEFAULT ''`,
	`source_hash TEXT NOT NULL DEFAULT ''`,
	`form TEXT NOT NULL DEFAULT 'text'`,
	`style TEXT NOT NULL DEFAULT ''`,
	`book TEXT NOT NULL DEFAULT ''`,
	`channel TEXT NOT NULL DEFAULT ''`,
	`title TEXT NOT NULL DEFAULT ''`,
	`pages INTEGER NOT NULL DEFAULT 0`,
	`size_label TEXT NOT NULL DEFAULT ''`,
	`item_count INTEGER NOT NULL DEFAULT 0`,
	`out_dir TEXT NOT NULL DEFAULT ''`,
}

func (s *Store) initSchema() error {
	_, err := s.db.Exec(`
CREATE TABLE IF NOT EXISTS history (
    id         TEXT PRIMARY KEY,
    ts         INTEGER NOT NULL DEFAULT 0,
    data       TEXT NOT NULL,
    group_key  TEXT NOT NULL DEFAULT '',
    source_hash TEXT NOT NULL DEFAULT '',
    form       TEXT NOT NULL DEFAULT 'text',
    style      TEXT NOT NULL DEFAULT '',
    book       TEXT NOT NULL DEFAULT '',
    channel    TEXT NOT NULL DEFAULT '',
    title      TEXT NOT NULL DEFAULT '',
    pages      INTEGER NOT NULL DEFAULT 0,
    size_label TEXT NOT NULL DEFAULT '',
    item_count INTEGER NOT NULL DEFAULT 0,
    out_dir    TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS ai_logs (
    id   TEXT PRIMARY KEY,
    ts   INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL
);
`)
	if err != nil {
		return fmt.Errorf("初始化数据表失败: %w", err)
	}

	// 兼容 0.9.4 及更早只有 (id, ts, data) 的 history 表
	rows, err := s.db.Query(`PRAGMA table_info(history)`)
	if err != nil {
		return err
	}
	existing := map[string]bool{}
	for rows.Next() {
		var cid int
		var name, typ string
		var notnull, pk int
		var dflt any
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			rows.Close()
			return err
		}
		existing[name] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, def := range summaryColumns {
		name := strings.Fields(def)[0]
		if !existing[name] {
			if _, err := s.db.Exec(`ALTER TABLE history ADD COLUMN ` + def); err != nil {
				return fmt.Errorf("补充历史摘要列 %s 失败: %w", name, err)
			}
		}
	}

	_, err = s.db.Exec(`
CREATE INDEX IF NOT EXISTS idx_history_group_ts ON history(group_key, ts DESC);
CREATE INDEX IF NOT EXISTS idx_history_ts ON history(ts DESC);
CREATE INDEX IF NOT EXISTS idx_ai_logs_ts ON ai_logs(ts DESC);
`)
	if err != nil {
		return fmt.Errorf("初始化索引失败: %w", err)
	}
	return nil
}

// Close 关闭数据库连接。
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// ------------------------------------------------------- 摘要解析与哈希

func trimJS(s string) string {
	return strings.TrimSpace(strings.Trim(s, "\uFEFF"))
}

// hashSourceTextUTF16 与前端 hashSourceText 完全一致的 UTF-16 双 32 位哈希。
func hashSourceTextUTF16(units []uint16) string {
	n := uint32(len(units))
	h1 := uint32(0xdeadbeef) ^ n
	h2 := uint32(0x41c6ce57) ^ n
	for _, ch := range units {
		h1 = (h1 ^ uint32(ch)) * uint32(2654435761)
		h2 = (h2 ^ uint32(ch)) * uint32(1597334677)
	}
	h1 = ((h1 ^ (h1 >> 16)) * uint32(2246822507)) ^ ((h2 ^ (h2 >> 13)) * uint32(3266489909))
	h2 = ((h2 ^ (h2 >> 16)) * uint32(2246822507)) ^ ((h1 ^ (h1 >> 13)) * uint32(3266489909))
	return fmt.Sprintf("%08x%08x-%s", h2, h1, strconv.FormatInt(int64(n), 36))
}

func hashSourceText(s string) string {
	return hashSourceTextUTF16(utf16.Encode([]rune(s)))
}

type rawHistoryProbe struct {
	ID         string `json:"id"`
	Ts         int64  `json:"ts"`
	Pages      int    `json:"pages"`
	SizeLabel  string `json:"sizeLabel"`
	OutDir     string `json:"outDir"`
	Book       string `json:"book"`
	Channel    string `json:"channel"`
	SourceText string `json:"sourceText"`
	Text       string `json:"text"`
	SourceHash string `json:"sourceHash"`
	Form       string `json:"form"`
	Style      string `json:"style"`
	Forum      struct {
		Titles   []string          `json:"titles"`
		Title    string            `json:"title"`
		Comments []json.RawMessage `json:"comments"`
	} `json:"forum"`
	Chat struct {
		Title    string            `json:"title"`
		Messages []json.RawMessage `json:"messages"`
	} `json:"chat"`
	QA struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	} `json:"qa"`
}

func parseHistorySummary(data string) (HistorySummary, error) {
	var p rawHistoryProbe
	if err := json.Unmarshal([]byte(data), &p); err != nil || p.ID == "" {
		return HistorySummary{}, errors.New("历史条目缺少有效的 id 或不是合法 JSON 对象")
	}

	st := p.SourceText
	if st == "" {
		st = p.Text
	}
	units := utf16.Encode([]rune(st))
	if len(units) > historyTextLimit {
		units = units[:historyTextLimit]
	}
	srcHash := p.SourceHash
	if srcHash == "" {
		srcHash = hashSourceTextUTF16(units)
	}
	book := p.Book
	workName := trimJS(book)
	groupKey := workName + "\u0000" + srcHash

	form := p.Form
	if form != "forum" && form != "chat" && form != "qa" {
		form = "text"
	}
	var title string
	var itemCount int
	switch form {
	case "forum":
		if len(p.Forum.Titles) > 0 && p.Forum.Titles[0] != "" {
			title = p.Forum.Titles[0]
		} else {
			title = p.Forum.Title
		}
		itemCount = len(p.Forum.Comments)
	case "chat":
		title = p.Chat.Title
		itemCount = len(p.Chat.Messages)
	case "qa":
		title = p.QA.Title
		itemCount = len(utf16.Encode([]rune(strings.TrimSpace(p.QA.Body))))
	default:
		title = p.Book
		if title == "" {
			title = p.Channel
		}
		if title == "" {
			trimmed := strings.TrimSpace(st)
			runes := []rune(trimmed)
			if len(runes) > 14 {
				runes = runes[:14]
			}
			if len(runes) > 0 {
				title = string(runes) + "…"
			}
		}
	}

	return HistorySummary{
		ID:         p.ID,
		Ts:         p.Ts,
		GroupKey:   groupKey,
		SourceHash: srcHash,
		Form:       form,
		Style:      p.Style,
		Book:       book,
		Channel:    p.Channel,
		Title:      title,
		Pages:      p.Pages,
		SizeLabel:  p.SizeLabel,
		ItemCount:  itemCount,
		OutDir:     p.OutDir,
	}, nil
}

func (s HistorySummary) dbArgs(data string) []any {
	return []any{
		s.ID, s.Ts, data, s.GroupKey, s.SourceHash, s.Form, s.Style, s.Book,
		s.Channel, s.Title, s.Pages, s.SizeLabel, s.ItemCount, s.OutDir,
	}
}

const historyUpsertSQL = `
INSERT INTO history(id, ts, data, group_key, source_hash, form, style, book, channel, title, pages, size_label, item_count, out_dir)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
  ts=excluded.ts, data=excluded.data, group_key=excluded.group_key, source_hash=excluded.source_hash,
  form=excluded.form, style=excluded.style, book=excluded.book, channel=excluded.channel, title=excluded.title,
  pages=excluded.pages, size_label=excluded.size_label, item_count=excluded.item_count, out_dir=excluded.out_dir`

const historyInsertIgnoreSQL = `
INSERT INTO history(id, ts, data, group_key, source_hash, form, style, book, channel, title, pages, size_label, item_count, out_dir)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO NOTHING`

func upsertHistoryTx(tx *sql.Tx, data string, overwrite bool) (HistorySummary, error) {
	sum, err := parseHistorySummary(data)
	if err != nil {
		return HistorySummary{}, err
	}
	q := historyUpsertSQL
	if !overwrite {
		q = historyInsertIgnoreSQL
	}
	_, err = tx.Exec(q, sum.dbArgs(data)...)
	return sum, err
}

// deleteSiblingGenerations 删除同组同形式同风格的其他生成快照（只针对 out_dir 为空的生成记录）。
func deleteSiblingGenerations(tx *sql.Tx, sum HistorySummary) error {
	if sum.OutDir != "" {
		return nil
	}
	_, err := tx.Exec(
		`DELETE FROM history WHERE group_key = ? AND form = ? AND style = ? AND out_dir = '' AND id != ?`,
		sum.GroupKey, sum.Form, sum.Style, sum.ID,
	)
	return err
}

func upsertAILogOne(tx *sql.Tx, data string) error {
	var m struct {
		ID string `json:"id"`
		Ts int64  `json:"ts"`
	}
	if err := json.Unmarshal([]byte(data), &m); err != nil || m.ID == "" {
		return errors.New("AI 日志缺少有效的 id 或不是合法 JSON 对象")
	}
	_, err := tx.Exec(
		`INSERT INTO ai_logs(id, ts, data) VALUES(?,?,?)
		 ON CONFLICT(id) DO UPDATE SET ts=excluded.ts, data=excluded.data`,
		m.ID, m.Ts, data,
	)
	return err
}

func trimAILogs(tx *sql.Tx) error {
	_, err := tx.Exec(
		`DELETE FROM ai_logs WHERE rowid NOT IN (
			SELECT rowid FROM ai_logs ORDER BY ts DESC, rowid DESC LIMIT ?
		)`, AILogLimit,
	)
	return err
}

func scanSummaries(rows *sql.Rows) ([]HistorySummary, error) {
	defer rows.Close()
	out := make([]HistorySummary, 0)
	for rows.Next() {
		var s HistorySummary
		if err := rows.Scan(
			&s.ID, &s.Ts, &s.GroupKey, &s.SourceHash, &s.Form, &s.Style, &s.Book,
			&s.Channel, &s.Title, &s.Pages, &s.SizeLabel, &s.ItemCount, &s.OutDir,
		); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// backfillSummaries 给升级前的旧行（group_key 为空）分批补齐摘要列。
func (s *Store) backfillSummaries() error {
	for {
		rows, err := s.db.Query(`SELECT rowid, data FROM history WHERE group_key = '' ORDER BY rowid LIMIT ?`, summaryBatchSize)
		if err != nil {
			return err
		}
		type item struct {
			rowid int64
			data  string
		}
		batch := make([]item, 0, summaryBatchSize)
		for rows.Next() {
			var it item
			if err := rows.Scan(&it.rowid, &it.data); err != nil {
				rows.Close()
				return err
			}
			batch = append(batch, it)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if len(batch) == 0 {
			return nil
		}

		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		for _, it := range batch {
			if _, err := upsertHistoryTx(tx, it.data, true); err != nil {
				// 手工损坏的行给一个非空 group_key，避免反复卡住回填
				fallback := HistorySummary{ID: fmt.Sprintf("corrupt-%d", it.rowid), Form: "text", GroupKey: fmt.Sprintf("\u0000corrupt-%d", it.rowid)}
				if _, err := tx.Exec(
					`UPDATE history SET group_key=?, form='text' WHERE rowid=?`,
					fallback.GroupKey, it.rowid,
				); err != nil {
					_ = tx.Rollback()
					return err
				}
			}
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
}

// ensureHistoryMigrated 首次读取历史前导入旧 history.json（只执行一次）。
func (s *Store) ensureHistoryMigrated() error {
	s.migrateOnce.Do(func() {
		s.migrateErr = s.migrateJSONFile(historyFile, func(tx *sql.Tx, item string) error {
			_, err := upsertHistoryTx(tx, item, true)
			return err
		}, 0)
	})
	return s.migrateErr
}

func (s *Store) list(table string) (string, error) {
	rows, err := s.db.Query(`SELECT data FROM ` + table + ` ORDER BY ts DESC, rowid DESC`)
	if err != nil {
		return "", err
	}
	defer rows.Close()

	// data 在写入时已校验为合法 JSON 对象，直接拼接，避免二次序列化重转义
	var sb strings.Builder
	sb.WriteByte('[')
	first := true
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return "", err
		}
		if !first {
			sb.WriteByte(',')
		}
		first = false
		sb.WriteString(raw)
	}
	sb.WriteByte(']')
	if err := rows.Err(); err != nil {
		return "", err
	}
	return sb.String(), nil
}

func (s *Store) migrateJSONFile(name string, upsert func(*sql.Tx, string) error, limit int) error {
	path := filepath.Join(s.dir, name)
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		// 文件损坏时不动原文件，正常返回库里已有数据
		return nil
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for _, item := range items {
		// 跳过缺 id 的坏条目，其余照常迁移
		_ = upsert(tx, string(item))
	}
	if limit > 0 {
		if err := trimAILogs(tx); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}

	backup := path + ".migrated.bak"
	if _, err := os.Stat(backup); err == nil {
		backup = fmt.Sprintf("%s.migrated.%d.bak", path, time.Now().UnixMilli())
	}
	// 数据已落库；改名失败不影响本次使用
	_ = os.Rename(path, backup)
	return nil
}

// ------------------------------------------------------- 历史查询与写入

func encodeGroupCursor(ts int64, groupKey string) string {
	return strconv.FormatInt(ts, 10) + "." + base64.RawStdEncoding.EncodeToString([]byte(groupKey))
}

func decodeGroupCursor(c string) (int64, string, error) {
	a, b, ok := strings.Cut(c, ".")
	if !ok {
		return 0, "", errors.New("历史分页游标格式无效")
	}
	ts, err := strconv.ParseInt(a, 10, 64)
	if err != nil {
		return 0, "", err
	}
	kb, err := base64.RawStdEncoding.DecodeString(b)
	return ts, string(kb), err
}

func (s *Store) queryGroupKeys(limit int, beforeTs int64, beforeKey string, hasCursor bool) ([]string, []int64, error) {
	var (
		rows *sql.Rows
		err  error
	)
	if hasCursor {
		rows, err = s.db.Query(`
SELECT group_key, last_ts FROM (
    SELECT group_key, MAX(ts) AS last_ts FROM history GROUP BY group_key
) WHERE last_ts < ? OR (last_ts = ? AND group_key < ?)
ORDER BY last_ts DESC, group_key DESC LIMIT ?`, beforeTs, beforeTs, beforeKey, limit+1)
	} else {
		rows, err = s.db.Query(`
SELECT group_key, last_ts FROM (
    SELECT group_key, MAX(ts) AS last_ts FROM history GROUP BY group_key
) ORDER BY last_ts DESC, group_key DESC LIMIT ?`, limit+1)
	}
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	keys := make([]string, 0, limit+1)
	tss := make([]int64, 0, limit+1)
	for rows.Next() {
		var k string
		var ts int64
		if err := rows.Scan(&k, &ts); err != nil {
			return nil, nil, err
		}
		keys = append(keys, k)
		tss = append(tss, ts)
	}
	return keys, tss, rows.Err()
}

// ListHistoryGroups 按「组」游标分页返回轻量摘要，绝不读取 data 大字段。
// cursor 为空表示第一页；limit 默认 20，上限 200。
func (s *Store) ListHistoryGroups(limit int, cursor string) (*HistoryGroupPage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureHistoryMigrated(); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 20
	}

	beforeTs, beforeKey := int64(0), ""
	hasCursor := cursor != ""
	if hasCursor {
		var err error
		beforeTs, beforeKey, err = decodeGroupCursor(cursor)
		if err != nil {
			return nil, err
		}
	}

	keys, tss, err := s.queryGroupKeys(limit, beforeTs, beforeKey, hasCursor)
	if err != nil {
		return nil, err
	}

	page := &HistoryGroupPage{Items: make([]HistorySummary, 0)}
	if len(keys) == 0 {
		return page, nil
	}
	if len(keys) > limit {
		page.HasMore = true
		keys = keys[:limit]
		tss = tss[:limit]
	}
	page.Cursor = encodeGroupCursor(tss[len(tss)-1], keys[len(keys)-1])

	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(keys)), ",")
	args := make([]any, len(keys))
	for i, k := range keys {
		args[i] = k
	}
	rows, err := s.db.Query(
		`SELECT `+summarySelectCols+` FROM history WHERE group_key IN (`+placeholders+`) ORDER BY ts DESC, rowid DESC`,
		args...,
	)
	if err != nil {
		return nil, err
	}
	items, err := scanSummaries(rows)
	if err != nil {
		return nil, err
	}
	page.Items = items
	return page, nil
}

// GetHistoryEntry 按主键 id 读取单条完整快照 JSON；不存在返回空字符串。
func (s *Store) GetHistoryEntry(id string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureHistoryMigrated(); err != nil {
		return "", err
	}
	var raw string
	err := s.db.QueryRow(`SELECT data FROM history WHERE id = ?`, id).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return raw, err
}

func canonicalJSON(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var v any
	if json.Unmarshal(raw, &v) != nil {
		return string(raw)
	}
	b, err := json.Marshal(v)
	if err != nil {
		return string(raw)
	}
	return string(b)
}

// isDuplicateExport 判断同一分钟内是否已有完全相同的导出记录（正文 + 背景 + 配置一致）。
func isDuplicateExport(tx *sql.Tx, sum HistorySummary, data string) (bool, error) {
	var cur struct {
		Text   string          `json:"text"`
		BgPath string          `json:"bgPath"`
		Config json.RawMessage `json:"config"`
	}
	if err := json.Unmarshal([]byte(data), &cur); err != nil {
		return false, nil
	}
	cfgKey := canonicalJSON(cur.Config)

	rows, err := tx.Query(
		`SELECT data FROM history WHERE form = ? AND book = ? AND out_dir = ? AND ts >= ? AND ts <= ?`,
		sum.Form, sum.Book, sum.OutDir, sum.Ts-60_000, sum.Ts,
	)
	if err != nil {
		return false, err
	}
	candidates := make([]string, 0, 4)
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			rows.Close()
			return false, err
		}
		candidates = append(candidates, raw)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return false, err
	}

	for _, c := range candidates {
		var it struct {
			Text   string          `json:"text"`
			BgPath string          `json:"bgPath"`
			Config json.RawMessage `json:"config"`
		}
		if json.Unmarshal([]byte(c), &it) != nil {
			continue
		}
		if it.Text == cur.Text && it.BgPath == cur.BgPath && canonicalJSON(it.Config) == cfgKey {
			return true, nil
		}
	}
	return false, nil
}

// SaveHistoryEntry 新增或原地更新一条完整历史快照，返回落库后的摘要。
// 导出记录 1 分钟内完全重复时跳过并返回 (nil, nil)。
func (s *Store) SaveHistoryEntry(data string) (*HistorySummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	sum, err := parseHistorySummary(data)
	if err != nil {
		return nil, err
	}
	if sum.OutDir != "" {
		dup, err := isDuplicateExport(tx, sum, data)
		if err != nil {
			return nil, err
		}
		if dup {
			return nil, nil
		}
	}
	if err := deleteSiblingGenerations(tx, sum); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(historyUpsertSQL, sum.dbArgs(data)...); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &sum, nil
}

// ImportHistory 批量导入 localStorage 遗留历史：只补缺，不覆盖库里已有同 id 记录。
func (s *Store) ImportHistory(raw string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var items []json.RawMessage
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return fmt.Errorf("导入内容不是合法 JSON 数组: %w", err)
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, item := range items {
		_, _ = upsertHistoryTx(tx, string(item), false)
	}
	return tx.Commit()
}

// UpdateHistoryMaterial 更新指定分组/形式/风格下最新一条生成记录的材料，
// 直接合并进库里的完整 data（不要求该记录已被分页加载到前端内存）。
// 未找到匹配记录时返回 (nil, nil)，由前端决定是否新建生成记录。
func (s *Store) UpdateHistoryMaterial(groupKey, form, style, material string) (*HistorySummary, error) {
	if (form != "forum" && form != "chat" && form != "qa") || !json.Valid([]byte(material)) {
		return nil, errors.New("材料形式或 JSON 内容无效")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var id, oldData string
	err = tx.QueryRow(
		`SELECT id, data FROM history WHERE group_key = ? AND form = ? AND style = ? AND out_dir = ''
		 ORDER BY ts DESC, rowid DESC LIMIT 1`,
		groupKey, form, style,
	).Scan(&id, &oldData)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(oldData), &fields); err != nil {
		return nil, err
	}
	fields[form] = json.RawMessage(material)
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(fields); err != nil {
		return nil, err
	}
	newData := strings.TrimSpace(buf.String())

	sum, err := parseHistorySummary(newData)
	if err != nil {
		return nil, err
	}
	if err := deleteSiblingGenerations(tx, sum); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(historyUpsertSQL, sum.dbArgs(newData)...); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &sum, nil
}

// DeleteHistory 按 id 删除一条或多条历史快照。
func (s *Store) DeleteHistory(ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	_, err := s.db.Exec(`DELETE FROM history WHERE id IN (`+placeholders+`)`, args...)
	return err
}

// DeleteHistoryGroup 按分组键删除该作品下的全部快照（含未加载到前端的页）。
func (s *Store) DeleteHistoryGroup(groupKey string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM history WHERE group_key = ?`, groupKey)
	return err
}

// ClearHistory 清空历史快照表。
func (s *Store) ClearHistory() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM history`)
	return err
}

// ------------------------------------------------------- AI 日志

// ListAILogs 返回全部 AI 日志（已按 30 条上限裁剪，最新在前）。
func (s *Store) ListAILogs() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.migrateJSONFile(aiLogFile, func(tx *sql.Tx, item string) error {
		return upsertAILogOne(tx, item)
	}, AILogLimit); err != nil {
		return "", err
	}
	return s.list("ai_logs")
}

// SaveAILog 新增或原地更新一条 AI 日志，并把表裁剪到上限。
func (s *Store) SaveAILog(data string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := upsertAILogOne(tx, data); err != nil {
		return err
	}
	if err := trimAILogs(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteAILog 删除一条 AI 日志。
func (s *Store) DeleteAILog(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM ai_logs WHERE id = ?`, id)
	return err
}

// ClearAILogs 清空 AI 日志表。
func (s *Store) ClearAILogs() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM ai_logs`)
	return err
}
