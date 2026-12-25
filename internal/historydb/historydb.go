// Package historydb 用 SQLite 持久化历史快照与 AI 生成日志。
//
// 每条记录的正文结构仍由前端定义与校验，这里只按 id/ts 存整份 JSON，
// 避免为嵌套的 config / forum / chat 快照维护一长串列。
package historydb

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

const (
	dbFileName  = "textweave.db"
	historyFile = "history.json"
	aiLogFile   = "ai-log.json"
	// AILogLimit AI 日志最多保留条数，与旧版 ai-log.json 的上限一致。
	AILogLimit = 30
)

// Store 封装一个配置目录下的 SQLite 数据库。
type Store struct {
	dir string
	db  *sql.DB
	mu  sync.Mutex // 串行化旧 JSON 迁移与读取，避免重复改名
}

// Open 打开（不存在则创建）目录下的 textweave.db。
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
	return s, nil
}

func (s *Store) initSchema() error {
	_, err := s.db.Exec(`
CREATE TABLE IF NOT EXISTS history (
    id   TEXT PRIMARY KEY,
    ts   INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_logs (
    id   TEXT PRIMARY KEY,
    ts   INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history_ts ON history(ts DESC);
CREATE INDEX IF NOT EXISTS idx_ai_logs_ts ON ai_logs(ts DESC);
`)
	if err != nil {
		return fmt.Errorf("初始化数据表失败: %w", err)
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

type rowMeta struct {
	ID string `json:"id"`
	Ts int64  `json:"ts"`
}

func parseMeta(data string) (rowMeta, error) {
	var m rowMeta
	if err := json.Unmarshal([]byte(data), &m); err != nil || m.ID == "" {
		return rowMeta{}, errors.New("记录缺少有效的 id 或不是合法 JSON 对象")
	}
	return m, nil
}

func upsertOne(tx *sql.Tx, table string, data string) error {
	m, err := parseMeta(data)
	if err != nil {
		return err
	}
	// UPSERT（而非 INSERT OR REPLACE）保留原 rowid，原地更新时排序位置不变。
	_, err = tx.Exec(
		`INSERT INTO `+table+`(id, ts, data) VALUES(?,?,?)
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

// migrateJSONFile 把旧版 JSON 数组文件导入表里（同 id 以文件为准），
// 成功后改名为 .migrated.bak 留作人工备份，不删除用户数据。
// 若旧版程序之后再次写出同名 JSON，下次启动会再次合并。
func (s *Store) migrateJSONFile(table, name string, limit int) error {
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
		_ = upsertOne(tx, table, string(item))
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

// ListHistory 返回全部历史快照（按 ts DESC, rowid DESC 的 JSON 数组字符串）。
func (s *Store) ListHistory() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.migrateJSONFile("history", historyFile, 0); err != nil {
		return "", err
	}
	return s.list("history")
}

// SaveHistoryEntry 新增或原地更新一条历史快照。
func (s *Store) SaveHistoryEntry(data string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := upsertOne(tx, "history", data); err != nil {
		return err
	}
	return tx.Commit()
}

// ImportHistory 批量导入历史快照（用于前端合并 localStorage 遗留数据）。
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
		_ = upsertOne(tx, "history", string(item))
	}
	return tx.Commit()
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

// ClearHistory 清空历史快照表。
func (s *Store) ClearHistory() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM history`)
	return err
}

// ListAILogs 返回全部 AI 日志（已按 30 条上限裁剪，最新在前）。
func (s *Store) ListAILogs() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.migrateJSONFile("ai_logs", aiLogFile, AILogLimit); err != nil {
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
	if err := upsertOne(tx, "ai_logs", data); err != nil {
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
