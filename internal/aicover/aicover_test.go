package aicover

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
)

// stubChat 只为验证工作流能编译，不产生任何网络请求。
type stubChat struct{ reply string }

func (s stubChat) Generate(_ context.Context, _ []*schema.Message, _ ...model.Option) (*schema.Message, error) {
	return schema.AssistantMessage(s.reply, nil), nil
}

func TestCompileGraph(t *testing.T) {
	cfg := &Config{}
	cfg.normalize()
	_, err := compileGraph(
		context.Background(), cfg, stubChat{reply: "一座雪山"},
		Request{CoverID: "cover-1", Width: 1080, Height: 1920}, "1080x1920", "png",
	)
	if err != nil {
		t.Fatalf("工作流应能编译: %v", err)
	}
}

func TestCleanPrompt(t *testing.T) {
	cases := map[string]string{
		"```\n一座雪山\n```":              "一座雪山",
		"提示词：一座雪山":                    "一座雪山",
		`"一座雪山"`:                      "一座雪山",
		"  Prompt: a snowy mountain ": "a snowy mountain",
	}
	for in, want := range cases {
		if got := cleanPrompt(in); got != want {
			t.Fatalf("cleanPrompt(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestNormalizeSize(t *testing.T) {
	size, format, err := normalizeSize(1080, 1920, "jpeg")
	if err != nil || size != "1080x1920" || format != "jpeg" {
		t.Fatalf("合法输入被拒绝: size=%q format=%q err=%v", size, format, err)
	}
	// 未知格式退回 png，避免接口收到空 output_format
	if _, format, _ := normalizeSize(1080, 1920, "bmp"); format != "png" {
		t.Fatalf("未知格式应退回 png，实际 %q", format)
	}
	if _, _, err := normalizeSize(0, 1920, "png"); err == nil {
		t.Fatal("非法尺寸应报错")
	}
}

// 提示词里的尺寸说明按「宽x高」拼，与请求体的 size 一致
func TestSizeSuffix(t *testing.T) {
	if got := sizeSuffix(1080, 1920); got != "\n尺寸为1080x1920。" {
		t.Fatalf("sizeSuffix(1080,1920) = %q", got)
	}
}

func TestRetryable(t *testing.T) {
	if retryable(&statusError{code: 401}) {
		t.Fatal("鉴权失败不应重试")
	}
	if !retryable(&statusError{code: 503}) || !retryable(&statusError{code: 429}) {
		t.Fatal("服务端故障与限流应重试")
	}
	if retryable(errors.New("参数错误")) {
		t.Fatal("普通错误不应重试")
	}
}

func TestParseOptimizeText(t *testing.T) {
	cases := map[string]string{
		`{"text":"正文\n第二段"}`:              "正文\n第二段",
		"```json\n{\"text\":\"正文\"}\n```": "正文",
		"说明如下：\n{\"text\":\"正文\"}\n以上。":   "正文",
		"不是 JSON 的正文":                     "不是 JSON 的正文",
	}
	for in, want := range cases {
		if got := parseOptimizeText(in); got != want {
			t.Fatalf("parseOptimizeText(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestOptimizeWithRejectsEmpty(t *testing.T) {
	_, err := optimizeWith(context.Background(), stubChat{reply: ""}, nil)
	if err == nil {
		t.Fatal("模型没返回正文时应报错，而不是写入空文本")
	}
}

func TestTruncate(t *testing.T) {
	if got := truncate("短正文", 8000); got != "短正文" {
		t.Fatalf("未超预算时不应改动，实际 %q", got)
	}
	long := strings.Repeat("字", 1200)
	got := truncate(long, 1000)
	if len([]rune(got)) >= len(long) || !strings.Contains(got, "节选") {
		t.Fatal("超预算正文应被截断并标注节选")
	}
}

func TestQaCoverPromptFillsPlaceholders(t *testing.T) {
	req := Request{
		Title:        "不烧心的追妻火葬场是什么样？",
		Author:       "雪糕",
		PageProgress: "03 / 12",
		Body: "救赎竹马的第十年，\n他依旧厌恶我。\n\n" +
			"又一次冷脸摔了早餐，等我眼巴巴去哄他吃下时。\n\n" +
			"我听见系统暴怒：【谁说你的任务是救赎他！】\n\n" +
			"是竹马妈妈说，裴飞性子冷淡，需要我的救赎。\n\n" +
			"所以我才会寸步不离照顾他，死皮赖脸缠着他。",
	}
	f := mergeQaCoverFields(qaCoverFields{}, false, req)
	p := composeQaCoverPrompt(f)
	for _, want := range []string{
		"【问题标题】\n不烧心的追妻火葬场是什么样？",
		"【作者昵称】\n雪糕",
		"【页面进度】\n03 / 12",
		"【进度占比】\n25%",
		"【读者情绪】\n震惊",
		"【读者吐槽】\n",
		"【读者补充】\n",
		"【回忆内容】\n是竹马妈妈说",
		"救赎竹马的第十年",
		"又一次冷脸摔了早餐",
		"所以我才会寸步不离照顾他",
		"读者吐槽卡片",
		"禁止使用机器人头像",
		"进度条的填充比例严格按【进度占比】绘制",
		"文字内容 100% 准确",
		"无乱码",
	} {
		if !strings.Contains(p, want) {
			t.Fatalf("提示词缺少内容 %q", want)
		}
	}
	if strings.Contains(p, "%!") {
		t.Fatalf("提示词格式化残留占位符: %s", p)
	}
	if strings.Contains(p, "【系统对话】") || strings.Contains(p, "【系统补充】") {
		t.Fatal("提示词仍残留系统占位符")
	}
}

func TestQaProgressPercent(t *testing.T) {
	cases := map[string]string{
		"03 / 12": "25%",
		"12 / 12": "100%",
		"01 / 03": "33%",
		"bad":     "按当前页占总页数比例",
	}
	for in, want := range cases {
		if got := qaProgressPercent(in); got != want {
			t.Fatalf("qaProgressPercent(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestParseQaCoverFields(t *testing.T) {
	raw := "```json\n{\"personaBg\":\"窗边背影\",\"keyPlot\":\"原文重点\",\"plotTag\":\"剧情冲突\",\"readerEmotion\":\"愤怒\",\"readerComment\":\"这剧情太气人了\"}\n```"
	f, ok := parseQaCoverFields(raw)
	if !ok || f.PersonaBg != "窗边背影" || f.KeyPlot != "原文重点" || f.PlotTag != "剧情冲突" || f.ReaderEmotion != "愤怒" || f.ReaderComment != "这剧情太气人了" {
		t.Fatalf("解析失败: ok=%v fields=%+v", ok, f)
	}
	if _, ok := parseQaCoverFields("不是 JSON"); ok {
		t.Fatal("非 JSON 不应解析成功")
	}
}
