package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"textweave/internal/agentapi"
	"textweave/internal/aicover"
	"textweave/internal/config"
	"textweave/internal/fonts"
	"textweave/internal/fsutil"
	"textweave/internal/historydb"
	"textweave/internal/imageinfo"
	"textweave/internal/picker"
	"textweave/internal/pyexec"
	"textweave/internal/screenpick"
	"textweave/internal/uitheme"
)

// Version 应用版本号，随构建可注入。
var Version = "0.9.4"

// App 是暴露给前端的绑定对象。
//
// 职责边界（对应产品方案 D-02）：Go 只负责文件选择、图片落盘、字体枚举、
// 配置持久化与子进程管理；一切渲染与排版都在前端 WebView2 中完成。
type App struct {
	ctx    context.Context
	runner *pyexec.Runner
	// agent 是本地控制口，供外部 agent 下发指令；启动失败时为 nil，不影响本体
	agent *agentapi.Server
	// histDB 存历史快照与 AI 日志，首次访问时惰性打开
	histMu sync.Mutex
	histDB *historydb.Store
}

// NewApp 创建应用实例。
func NewApp() *App {
	return &App{runner: pyexec.New("")}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	// 在窗口显示前按本机保存的偏好设置原生主题，避免标题栏先白后黑。
	uitheme.Apply(ctx, config.LoadUITheme())

	// 本地控制口：把外部 agent 的指令转成前端事件。
	// 失败只打日志，核心渲染链路照常可用。
	srv, err := agentapi.Start(config.MustDir(), Version, func(event string, data any) {
		wailsruntime.EventsEmit(ctx, event, data)
	})
	if err != nil {
		println("[agentapi]", err.Error())
		return
	}
	a.agent = srv
}

func (a *App) shutdown(_ context.Context) {
	if a.agent != nil {
		a.agent.Close()
		a.agent = nil
	}
	a.histMu.Lock()
	if a.histDB != nil {
		_ = a.histDB.Close()
		a.histDB = nil
	}
	a.histMu.Unlock()
}

func (a *App) historyStore() (*historydb.Store, error) {
	a.histMu.Lock()
	defer a.histMu.Unlock()
	if a.histDB != nil {
		return a.histDB, nil
	}
	s, err := historydb.Open(config.MustDir())
	if err != nil {
		return nil, err
	}
	a.histDB = s
	return s, nil
}

// AgentReply 前端处理完一条 agent 指令后的回执，把结果交回等待中的 HTTP 请求。
func (a *App) AgentReply(id string, payload string) error {
	if a.agent == nil {
		return agentapi.ErrNotStarted
	}
	a.agent.Respond(id, payload)
	return nil
}

// ---------------------------------------------------------------- 界面主题

// GetUITheme 返回本机保存的界面主题模式：light / dark / system。
func (a *App) GetUITheme() string { return config.LoadUITheme() }

// SetUITheme 保存界面主题并立即同步原生窗口外观。
func (a *App) SetUITheme(mode string) error {
	if err := config.SaveUITheme(mode); err != nil {
		return err
	}
	uitheme.Apply(a.ctx, config.LoadUITheme())
	return nil
}

// ---------------------------------------------------------------- 文件选择

// PickImage 选择背景图。
func (a *App) PickImage() (string, error) { return picker.ImageFile(a.ctx) }

// PickTextFile 选择要导入的文本文件。
func (a *App) PickTextFile() (string, error) { return picker.TextFile(a.ctx) }

// PickFontFile 选择要导入的字体文件。
func (a *App) PickFontFile() (string, error) { return picker.FontFile(a.ctx) }

// PickOutputDir 选择输出目录。
func (a *App) PickOutputDir() (string, error) { return picker.OutputDir(a.ctx) }

// PickScreenColor 屏幕取色：左键确认、右键或 Esc 取消；取消返回空串。
func (a *App) PickScreenColor() (string, error) { return screenpick.Pick() }

// ---------------------------------------------------------------- 读取

// ReadTextFile 读取文本文件内容。
func (a *App) ReadTextFile(path string) (string, error) {
	if !fsutil.FileExists(path) {
		return "", fmt.Errorf("文件不存在: %s", path)
	}
	return fsutil.ReadTextFile(path)
}

// ReadFileBase64 读取任意文件并返回 base64，供前端构造 Blob / FontFace。
func (a *App) ReadFileBase64(path string) (string, error) {
	if !fsutil.FileExists(path) {
		return "", fmt.Errorf("文件不存在: %s", path)
	}
	return fsutil.ReadFileBase64(path)
}

// ProbeImage 读取背景图的尺寸与格式信息。
func (a *App) ProbeImage(path string) (*imageinfo.Info, error) {
	return imageinfo.Probe(path)
}

// ---------------------------------------------------------------- 保存

// SaveImage 将一张渲染结果（base64）写入指定目录。
func (a *App) SaveImage(dir, filename, data string) (string, error) {
	return fsutil.SaveImage(dir, filename, data)
}

// SaveZip 将多张渲染结果打包为 zip 写入指定目录。
func (a *App) SaveZip(dir, zipName string, entries []fsutil.ZipEntry) (string, error) {
	return fsutil.SaveZip(dir, zipName, entries)
}

// RevealInFolder 在系统文件管理器中定位到指定路径。
func (a *App) RevealInFolder(path string) error {
	if path == "" {
		return fmt.Errorf("路径为空")
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		// explorer 的 /select 参数无法正确接受带逗号的路径，改用 /select, 形式
		cmd = exec.Command("explorer", "/select,"+filepath.FromSlash(path))
	case "darwin":
		cmd = exec.Command("open", "-R", path)
	default:
		dir := path
		if st, err := os.Stat(path); err == nil && !st.IsDir() {
			dir = filepath.Dir(path)
		}
		cmd = exec.Command("xdg-open", dir)
	}
	return cmd.Start()
}

// ---------------------------------------------------------------- 配置

// LoadConfig 读取上次保存的参数配置（原始 JSON 字符串，空字符串表示尚无配置）。
func (a *App) LoadConfig() (string, error) { return config.LoadConfig() }

// SaveConfig 保存参数配置。
func (a *App) SaveConfig(raw string) error { return config.SaveConfig(raw) }

// ConfigDir 返回应用数据目录，便于界面展示。
func (a *App) ConfigDir() string { return config.MustDir() }

// ReadCache 读取配置目录下的命名数据文件（历史任务等本机数据）。
func (a *App) ReadCache(name string) (string, error) { return config.ReadCache(name) }

// WriteCache 写入配置目录下的命名数据文件，拒绝非 JSON 内容。
func (a *App) WriteCache(name string, raw string) error {
	if !json.Valid([]byte(raw)) {
		return fmt.Errorf("内容不是合法 JSON，已拒绝写入")
	}
	return config.WriteCache(name, raw)
}

// ------------------------------------------------ 历史快照与 AI 日志（SQLite）

// ListHistoryGroups 按「作品分组」游标分页返回轻量摘要（只读摘要列，不读完整快照）。
func (a *App) ListHistoryGroups(limit int, cursor string) (*historydb.HistoryGroupPage, error) {
	s, err := a.historyStore()
	if err != nil {
		return nil, err
	}
	return s.ListHistoryGroups(limit, cursor)
}

// GetHistoryEntry 按 id 返回单条完整历史快照 JSON（复现时调用）。
func (a *App) GetHistoryEntry(id string) (string, error) {
	s, err := a.historyStore()
	if err != nil {
		return "", err
	}
	return s.GetHistoryEntry(id)
}

// SaveHistoryEntry 新增或原地更新一条历史快照（JSON 对象字符串），返回摘要；去重跳过返回 nil。
func (a *App) SaveHistoryEntry(entry string) (*historydb.HistorySummary, error) {
	s, err := a.historyStore()
	if err != nil {
		return nil, err
	}
	return s.SaveHistoryEntry(entry)
}

// ImportHistory 批量导入历史快照（用于合并 localStorage 旧数据）。
func (a *App) ImportHistory(raw string) error {
	s, err := a.historyStore()
	if err != nil {
		return err
	}
	return s.ImportHistory(raw)
}

// DeleteHistoryEntries 按 id 删除一条或多条历史快照。
func (a *App) DeleteHistoryEntries(ids []string) error {
	s, err := a.historyStore()
	if err != nil {
		return err
	}
	return s.DeleteHistory(ids)
}

// UpdateHistoryMaterial 更新库里匹配分组的最新生成记录材料，返回更新后的摘要；未匹配返回 nil。
func (a *App) UpdateHistoryMaterial(groupKey, form, style, material string) (*historydb.HistorySummary, error) {
	s, err := a.historyStore()
	if err != nil {
		return nil, err
	}
	return s.UpdateHistoryMaterial(groupKey, form, style, material)
}

// DeleteHistoryGroup 按分组键删除该作品下的全部历史快照。
func (a *App) DeleteHistoryGroup(groupKey string) error {
	s, err := a.historyStore()
	if err != nil {
		return err
	}
	return s.DeleteHistoryGroup(groupKey)
}

// ClearHistory 清空全部历史快照。
func (a *App) ClearHistory() error {
	s, err := a.historyStore()
	if err != nil {
		return err
	}
	return s.ClearHistory()
}

// LoadAILogs 返回 AI 生成日志 JSON 数组字符串（首次调用会导入旧 ai-log.json）。
func (a *App) LoadAILogs() (string, error) {
	s, err := a.historyStore()
	if err != nil {
		return "", err
	}
	return s.ListAILogs()
}

// SaveAILog 新增或原地更新一条 AI 日志，最多保留 30 条。
func (a *App) SaveAILog(entry string) error {
	s, err := a.historyStore()
	if err != nil {
		return err
	}
	return s.SaveAILog(entry)
}

// DeleteAILog 删除一条 AI 日志。
func (a *App) DeleteAILog(id string) error {
	s, err := a.historyStore()
	if err != nil {
		return err
	}
	return s.DeleteAILog(id)
}

// ClearAILogs 清空全部 AI 日志。
func (a *App) ClearAILogs() error {
	s, err := a.historyStore()
	if err != nil {
		return err
	}
	return s.ClearAILogs()
}

// ---------------------------------------------------------------- AI 封面

// LoadAIConfig 读取 AI 供应商配置（原始 JSON，含密钥，仅本机使用）。
func (a *App) LoadAIConfig() (string, error) { return aicover.LoadRaw() }

// SaveAIConfig 保存 AI 供应商配置。
func (a *App) SaveAIConfig(raw string) error { return aicover.SaveRaw(raw) }

// GenerateCover 跑一次「正文 → 提示词 → 图片」工作流，图片落盘后返回路径。
//
// 阻塞到生成为止；取消由 CancelCover 触发（jobID 用封面 id，多封面互不影响）。
func (a *App) GenerateCover(jobID string, req aicover.Request) (*aicover.Result, error) {
	ctx, finish := aicover.Start(a.ctx, jobID)
	defer finish()
	if req.Mode == "qa" {
		return aicover.RunQaCover(ctx, req)
	}
	return aicover.Run(ctx, req)
}

// CancelCover 取消进行中的生成；任务已结束时无副作用。
func (a *App) CancelCover(jobID string) { aicover.Cancel(jobID) }

// OptimizeText 用文本优化模型把原文改写成某种风格素材，只返回正文。
// jobID 用风格名：重新生成会取消同风格上一次未完成的请求，避免旧结果回写。
func (a *App) OptimizeText(jobID string, req aicover.OptimizeRequest) (*aicover.OptimizeResult, error) {
	ctx, finish := aicover.Start(a.ctx, jobID)
	defer finish()
	return aicover.RunOptimize(ctx, req)
}

// PickAIConfigFile 选择要导入的 AI 配置文件（.json）。用户取消时返回空字符串。
func (a *App) PickAIConfigFile() (string, error) { return picker.JSONFile(a.ctx) }

// PickAIConfigSavePath 选择 AI 配置的导出路径。用户取消时返回空字符串。
func (a *App) PickAIConfigSavePath() (string, error) { return picker.SaveJSON(a.ctx) }

// PickTemplateFile 选择要导入的模板文件（.json）。用户取消时返回空字符串。
// 走原生对话框而不是 HTML <input type="file">，避开 WebView2 v159 原生文件框闪退/不弹出的问题。
func (a *App) PickTemplateFile() (string, error) { return picker.TemplateJSONFile(a.ctx) }

// WriteTextFile 把文本写入指定路径（导出 AI 配置用）。
func (a *App) WriteTextFile(path string, content string) error {
	return fsutil.WriteTextFile(path, content)
}

// ---------------------------------------------------------------- 字体

// ListFonts 枚举可用字体（仅返回覆盖汉字区的字体）。
func (a *App) ListFonts() ([]fonts.Entry, error) { return fonts.Enumerate() }

// ImportFont 校验并导入用户字体。
func (a *App) ImportFont(src string) (*fonts.Entry, error) { return fonts.ImportUserFont(src) }

// RemoveFont 移除已导入的用户字体。
func (a *App) RemoveFont(path string) error { return fonts.RemoveUserFont(path) }

// ---------------------------------------------------------------- Python 增强通道

// PyStatus 返回 Python 通道状态，供界面展示与降级判断。
func (a *App) PyStatus() pyexec.Status { return a.runner.GetStatus() }

// PyRun 执行一个 Python 脚本，args 为 JSON 字符串。
//
// 该通道为预留扩展位，当前版本不承载核心功能；Python 缺失时返回明确错误，
// 前端据此将相关入口置灰，核心渲染链路完全不受影响。
func (a *App) PyRun(script string, args string) (pyexec.Result, error) {
	var payload any
	if s := strings.TrimSpace(args); s != "" && s != "null" {
		if !json.Valid([]byte(s)) {
			return pyexec.Result{}, fmt.Errorf("args 不是合法 JSON")
		}
		payload = json.RawMessage(s)
	}
	res, err := a.runner.Run(a.ctx, script, payload)
	if res == nil {
		return pyexec.Result{OK: false, Error: errString(err)}, err
	}
	return *res, err
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// ---------------------------------------------------------------- 杂项

// AppInfo 返回应用元信息。
func (a *App) AppInfo() map[string]string {
	info := map[string]string{
		"name":      "文织 TextWeave",
		"version":   Version,
		"goVersion": runtime.Version(),
		"os":        runtime.GOOS,
		"arch":      runtime.GOARCH,
		"configDir": config.MustDir(),
	}
	if a.agent != nil {
		info["agentUrl"] = a.agent.URL()
	}
	return info
}
