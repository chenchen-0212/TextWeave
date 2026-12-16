package aicover

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/schema"
)

// 问答模式 AI 封面的固定生图提示词：整体风格与配色由这段模板控制，
// 文本模型只负责填写下面「可替换的地方」，避免自由发挥把版式改跑偏。
const qaCoverGuide = `生图：生成一张 9:16 竖屏手机截图风格的小说投流素材 UI，整体参考知乎问答社区的真实移动端界面，采用深色电影感视觉设计。

### 一、整体视觉风格

- 知乎问答社区 UI 风格，保留真实社交平台的布局结构。
- 深黑蓝色背景，搭配冷色调电影光影。
- 整体呈现高级、神秘、压抑、具有故事氛围的视觉效果。
- 使用精致的中文排版，突出小说阅读体验。
- 不是普通小说阅读器，而是一个具有沉浸式故事感的社交问答页面。
- 视觉元素丰富，但不能影响正文阅读。

### 二、顶部问题区域

顶部设计为知乎风格的导航栏：

- 手机状态栏：时间、信号、WiFi、电量。
- 返回按钮。
- 邀请回答、写回答、搜索图标。
- 展示小说问题标题，使用较大的白色粗体中文字体。
- 问题区域使用一张电影感人物背景图。

背景图要求：
- 一名年轻女性背对镜头，坐在窗边。
- 长发，穿着浅色衣服。
- 窗外是模糊的城市夜景。
- 蓝灰色冷调，具有孤独、压抑的情绪。
- 人物位于画面右侧，左侧留出足够空间展示标题。
- 图片与深色 UI 自然融合。

### 三、作者信息区域

采用真实知乎回答作者信息布局：

- 左侧圆形头像。
- 作者昵称和认证标识。
- 作者简介。
- 蓝色关注按钮。
- 分享图标。
- 下方显示点赞人数和正在观看人数。
- 使用深色半透明背景，与顶部区域自然衔接。

### 四、小说正文区域

正文是整个画面的视觉重点。

采用图文结合的电影感小说排版。

**1. 剧情标签**

在正文顶部设置一个小型圆角标签：
- 火焰图标。
- 粉红色背景。
- 标签文字：剧情冲突。
- 微弱外发光效果。

**2. 剧情重点句**

- 使用大字号中文衬线字体。
- 第一行使用白色。
- 最关键的情绪句使用珊瑚红或粉红色。
- 使用手绘风格的红色下划线突出重点。
- 右侧或背景可以加入一张与剧情相关的小型电影感插画。
- 插画不能遮挡文字。

**3. 普通剧情叙述**

- 使用清晰的浅灰白色中文字体。
- 字号适中，行间距舒适。
- 保持自然的段落布局。
- 不要每句话都使用特殊效果。

### 五、读者吐槽卡片

当剧情出现转折、冲突、反差或重要对话时，使用独立的读者吐槽卡片，制造真实评论区热评与追更感。

卡片设计：

- 深蓝灰色渐变背景。
- 蓝紫色细边框。
- 圆角矩形。
- 左侧放置一个普通读者的头像（扁平可爱的人物读者形象，禁止使用机器人头像）。
- 顶部显示角色名称：读者。
- 添加紫色情绪标签：使用符合当前剧情的具体情绪词（如愤怒、震惊、心疼、疑惑、讽刺），禁止写“情绪异常”。
- 右上角显示橙色警告标识。
- 卡片正文使用较大字号，内容为口语化、有梗、有情绪的读者吐槽/热评，用来吸引用户继续往下看。
- 重要关键词使用金黄色或珊瑚红强调。
- 卡片四周可以有少量科技感线条和光效。

卡片要具有独立的视觉辨识度，但不能像游戏技能面板。

### 六、普通回忆与引用区域

- 普通叙述保持浅灰白色。
- 回忆或引用内容使用左侧蓝色竖线。
- 适当调整文字缩进。
- 重要台词可以使用稍大的字号。
- 保持整段内容自然连续。

### 七、底部故事进度区域

设计一个深色半透明圆角进度卡片：

- 左侧显示书本图标。
- 文案：故事正在继续。
- 中间显示蓝色阅读进度条，进度条的填充比例严格按【进度占比】绘制，即当前页数除以总页数的比例。
- 右侧显示当前页数，例如 03/12。
- 下方显示一句粉红色重点剧情句。

### 八、配色规范

- 主背景：#101521
- 卡片背景：#20283A
- 正文白色：#E8EAF2
- 次要文字：#929BB0
- 交互蓝色：#3985FF
- 剧情强调：#FF788B
- 警告橙色：#FFAA42
- 读者卡片紫色：#8277FF

### 九、排版与生成要求

- 硬性规则：画面中出现的所有中文文字必须与下方「可替换的地方」逐字一致，文字内容 100% 准确；不得出现错字、漏字、多字、乱码、伪文字、笔画粘连、重叠或字体变形；除明确提供的文字外，不要自行编造任何文字。
- 严格遵循 9:16 手机竖屏比例。
- 所有 UI 元素符合真实手机屏幕的布局。
- 文字不能被背景图片遮挡。
- 保证中文字体清晰、易读。
- 合理控制正文密度，避免过度拥挤。
- 背景插画、读者吐槽卡片、正文排版形成明确的视觉层次。
- 不要出现无关按钮、无意义装饰和随机文字。
- 不要设计成游戏界面或传统小说阅读器。

最终效果：一张具有真实知乎社区质感、电影级视觉氛围和沉浸式小说阅读体验的高品质投流素材 UI 截图。再次强调：所有文字必须清晰、准确、无乱码、无错别字，并严格逐字使用提供的文本。`

const qaAnalyzeSystemPrompt = `你是小说投流素材编辑。根据用户提供的问题标题、作者昵称、风格、问答正文与小说原文，填写一张知乎问答风格竖屏 UI 截图里的可替换内容。

规则：
1. 只输出一个 JSON 对象，不要输出解释、Markdown 代码块或额外文字。
2. 所有字段值必须是清晰、规范、可直接排版的简体中文或数字，不要输出 Markdown 符号、乱码、方块字或错别字。
3. 重点剧情、普通叙述、回忆内容、底部悬念必须逐字引用提供的小说原文或问答正文，不得改写、概括、扩写或编造剧情；找不到对应内容时填空字符串。
4. 人物背景图、剧情插画各用一句简短中文画面描述，不改变原文氛围。
5. 剧情标签不超过 6 个字。
6. readerEmotion 是根据当前剧情判断出的确切情绪词（如愤怒、震惊、心疼、疑惑、讽刺），禁止使用“情绪异常”。
7. readerComment、readerReply 写成口语化、有梗、有情绪的读者吐槽/热评，用来吸引用户继续阅读；可引用原文冲突制造悬念，但不要编造新剧情，每条不超过 40 个字。
8. JSON 字段固定为：personaBg、plotIllustration、plotTag、keyPlot、narration、readerEmotion、readerComment、readerReply、memory、cliffhanger。`

const qaCoverFieldsTemplate = `可替换的地方：

【问题标题】
%s

【作者昵称】
%s

【人物背景图】
%s

【剧情插画】
%s

【剧情标签】
%s

【重点剧情】
%s

【普通叙述】
%s

【读者情绪】
%s

【读者吐槽】
%s

【读者补充】
%s

【回忆内容】
%s

【底部悬念】
%s

【页面进度】
%s

【进度占比】
%s`

type qaCoverFields struct {
	PersonaBg        string `json:"personaBg"`
	PlotIllustration string `json:"plotIllustration"`
	PlotTag          string `json:"plotTag"`
	KeyPlot          string `json:"keyPlot"`
	Narration        string `json:"narration"`
	ReaderEmotion    string `json:"readerEmotion"`
	ReaderComment    string `json:"readerComment"`
	ReaderReply      string `json:"readerReply"`
	Memory           string `json:"memory"`
	Cliffhanger      string `json:"cliffhanger"`
	Title            string `json:"-"`
	Author           string `json:"-"`
	PageProgress     string `json:"-"`
	ProgressPercent  string `json:"-"`
}

func qaAnalyzeUserMessage(req Request, article, body string) string {
	style := strings.TrimSpace(req.Style)
	if style == "" {
		style = "未指定"
	}
	return fmt.Sprintf(`【问题标题】
%s

【作者昵称】
%s

【素材风格】
%s

【页面进度】
%s

【问答正文】
%s

【小说原文】
%s`, strings.TrimSpace(req.Title), strings.TrimSpace(req.Author), style, strings.TrimSpace(req.PageProgress), body, article)
}

func parseQaCoverFields(raw string) (qaCoverFields, bool) {
	s := stripFence(raw)
	i := strings.Index(s, "{")
	j := strings.LastIndex(s, "}")
	if i >= 0 && j > i {
		s = s[i : j+1]
	}
	var f qaCoverFields
	if err := json.Unmarshal([]byte(s), &f); err != nil {
		return qaCoverFields{}, false
	}
	return f, true
}

func splitQaParagraphs(s string) []string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	var out []string
	var cur []string
	flush := func() {
		if len(cur) > 0 {
			out = append(out, strings.Join(cur, "\n"))
			cur = nil
		}
	}
	for _, line := range strings.Split(s, "\n") {
		t := strings.TrimSpace(line)
		if t == "" {
			flush()
			continue
		}
		cur = append(cur, t)
	}
	flush()
	if len(out) <= 1 {
		var lines []string
		for _, line := range strings.Split(s, "\n") {
			if t := strings.TrimSpace(line); t != "" {
				lines = append(lines, t)
			}
		}
		if len(lines) > 1 {
			return lines
		}
	}
	return out
}

func containsAny(s string, needles ...string) bool {
	for _, n := range needles {
		if strings.Contains(s, n) {
			return true
		}
	}
	return false
}

// qaProgressPercent 把「当前页 / 总页数」换算成进度条百分比。
func qaProgressPercent(pageProgress string) string {
	s := strings.ReplaceAll(strings.TrimSpace(pageProgress), "／", "/")
	parts := strings.SplitN(s, "/", 2)
	if len(parts) != 2 {
		return "按当前页占总页数比例"
	}
	cur, err1 := strconv.Atoi(strings.TrimSpace(parts[0]))
	total, err2 := strconv.Atoi(strings.TrimSpace(parts[1]))
	if err1 != nil || err2 != nil || total <= 0 {
		return "按当前页占总页数比例"
	}
	if cur < 0 {
		cur = 0
	}
	if cur > total {
		cur = total
	}
	return fmt.Sprintf("%d%%", (cur*100+total/2)/total)
}

// fallbackQaCoverFields 在文本模型返回坏 JSON 或漏字段时兜底，
// 正文引用仍直接来自问答正文，不臆造剧情。
func fallbackQaCoverFields(req Request) qaCoverFields {
	f := qaCoverFields{
		PersonaBg:        "孤独的年轻女性坐在夜晚的窗边，背对镜头，长发，穿浅色衣服，窗外是模糊的城市夜景，蓝灰色冷调。",
		PlotIllustration: "一朵枯萎的白玫瑰，散落在冰冷的地面。",
		PlotTag:          "剧情冲突",
		ReaderEmotion:    "震惊",
		ReaderComment:    "这剧情也太戳心了吧，付出十年竟然换来这样的对待？",
		ReaderReply:      "越看越想知道真相，后面到底会怎样反转？",
		Title:            strings.TrimSpace(req.Title),
		Author:           strings.TrimSpace(req.Author),
		PageProgress:     strings.TrimSpace(req.PageProgress),
	}
	paras := splitQaParagraphs(req.Body)
	if len(paras) == 0 {
		paras = splitQaParagraphs(req.Article)
	}
	if len(paras) == 0 {
		return f
	}
	used := make([]bool, len(paras))
	take := func(i int) {
		if i >= 0 && i < len(paras) {
			used[i] = true
		}
	}
	f.KeyPlot = paras[0]
	take(0)
	if len(paras) > 1 {
		f.Narration = paras[1]
		take(1)
	}
	find := func(pred func(string) bool) string {
		for i := 0; i < len(paras); i++ {
			if !used[i] && pred(paras[i]) {
				used[i] = true
				return paras[i]
			}
		}
		return ""
	}
	f.Memory = find(func(p string) bool {
		return containsAny(p, "妈妈", "以前", "曾经", "记得")
	})
	for i := len(paras) - 1; i >= 0; i-- {
		if !used[i] {
			f.Cliffhanger = paras[i]
			take(i)
			break
		}
	}
	if f.Cliffhanger == "" {
		f.Cliffhanger = paras[len(paras)-1]
	}
	return f
}

func mergeQaCoverFields(llmFields qaCoverFields, ok bool, req Request) qaCoverFields {
	fb := fallbackQaCoverFields(req)
	pick := func(v, fallback string) string {
		if t := strings.TrimSpace(v); t != "" {
			return t
		}
		return fallback
	}
	merge := func(base qaCoverFields) qaCoverFields {
		pageProgress := strings.TrimSpace(req.PageProgress)
		return qaCoverFields{
			PersonaBg:        pick(base.PersonaBg, fb.PersonaBg),
			PlotIllustration: pick(base.PlotIllustration, fb.PlotIllustration),
			PlotTag:          pick(base.PlotTag, fb.PlotTag),
			KeyPlot:          pick(base.KeyPlot, fb.KeyPlot),
			Narration:        pick(base.Narration, fb.Narration),
			ReaderEmotion:    pick(base.ReaderEmotion, fb.ReaderEmotion),
			ReaderComment:    pick(base.ReaderComment, fb.ReaderComment),
			ReaderReply:      pick(base.ReaderReply, fb.ReaderReply),
			Memory:           pick(base.Memory, fb.Memory),
			Cliffhanger:      pick(base.Cliffhanger, fb.Cliffhanger),
			Title:            strings.TrimSpace(req.Title),
			Author:           strings.TrimSpace(req.Author),
			PageProgress:     pageProgress,
			ProgressPercent:  qaProgressPercent(pageProgress),
		}
	}
	if !ok {
		return merge(qaCoverFields{})
	}
	return merge(llmFields)
}

func composeQaCoverPrompt(f qaCoverFields) string {
	return qaCoverGuide + "\n\n" + fmt.Sprintf(
		qaCoverFieldsTemplate,
		f.Title, f.Author, f.PersonaBg, f.PlotIllustration, f.PlotTag,
		f.KeyPlot, f.Narration, f.ReaderEmotion, f.ReaderComment, f.ReaderReply,
		f.Memory, f.Cliffhanger, f.PageProgress, f.ProgressPercent,
	)
}

// RunQaCover 跑问答模式的 AI 封面链路：
// 问答素材/原文 → 文本模型填占位字段 → 组装固定生图提示词 → 生图模型出图落盘。
func RunQaCover(ctx context.Context, req Request) (*Result, error) {
	cfg, err := Load()
	if err != nil {
		return nil, err
	}
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	article := strings.TrimSpace(req.Article)
	body := strings.TrimSpace(req.Body)
	if article == "" && body == "" {
		return nil, errors.New("正文为空，无法生成封面")
	}
	if strings.TrimSpace(req.Title) == "" {
		req.Title = "未命名问题"
	}
	if strings.TrimSpace(req.Author) == "" {
		req.Author = "匿名用户"
	}
	if strings.TrimSpace(req.PageProgress) == "" {
		req.PageProgress = "01 / 01"
	}
	size, format, err := normalizeSize(req.Width, req.Height, req.Format)
	if err != nil {
		return nil, err
	}

	cm, err := openai.NewChatModel(ctx, &openai.ChatModelConfig{
		BaseURL: cfg.LLM.BaseURL,
		APIKey:  cfg.LLM.APIKey,
		Model:   cfg.LLM.Model,
		Timeout: chatTimeout,
	})
	if err != nil {
		return nil, fmt.Errorf("初始化文本模型失败: %w", err)
	}
	budget := cfg.LLM.ContextLength
	if budget <= 0 {
		budget = 8000
	}
	msgs := []*schema.Message{
		schema.SystemMessage(qaAnalyzeSystemPrompt),
		schema.UserMessage(qaAnalyzeUserMessage(req, truncate(article, budget/2), truncate(body, budget/2))),
	}
	msg, err := withRetry(ctx, func() (*schema.Message, error) { return cm.Generate(ctx, msgs) })
	if err != nil {
		return nil, fmt.Errorf("文本模型调用失败: %w", err)
	}
	parsed, ok := parseQaCoverFields(msg.Content)
	fields := mergeQaCoverFields(parsed, ok, req)
	prompt := composeQaCoverPrompt(fields) + sizeSuffix(req.Width, req.Height)
	b64, err := generateImage(ctx, cfg.Image, prompt, size, format)
	if err != nil {
		return nil, fmt.Errorf("生图失败: %w", err)
	}
	path, err := saveCover(req.CoverID, format, b64)
	if err != nil {
		return nil, err
	}
	return &Result{Path: path, Prompt: prompt}, nil
}
