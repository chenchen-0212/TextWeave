package aicover

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/schema"
)

// OptimizeRequest 一次文本素材优化的输入：风格 prompt 由前端内置，原文由用户提供。
type OptimizeRequest struct {
	Article string `json:"article"`
	Prompt  string `json:"prompt"`
	// UseLLM 用「文本模型」而不是独立的「文本优化模型」。
	// 论坛帖子体走这条：内容结构由 prompt 决定，不需要再维护一套连接配置。
	UseLLM bool `json:"useLlm"`
}

// OptimizeResult 只回正文；标题、开头版本与分析由 prompt 要求模型丢弃。
type OptimizeResult struct {
	Text string `json:"text"`
}

// RunOptimize 用独立的文本优化模型跑一次单轮对话。
//
// 不套 Eino Graph：这里只有「system+user → 一段正文」一步，Graph 是给
// 封面那条三步链路用的。重试、超时、截断都复用同包的实现。
func RunOptimize(ctx context.Context, req OptimizeRequest) (*OptimizeResult, error) {
	cfg, err := Load()
	if err != nil {
		return nil, err
	}
	if req.UseLLM {
		if err := cfg.ValidateLLM(); err != nil {
			return nil, err
		}
	} else if err := cfg.ValidateOptimize(); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.Article) == "" {
		return nil, errors.New("正文为空，无法优化")
	}
	if strings.TrimSpace(req.Prompt) == "" {
		return nil, errors.New("缺少风格提示词，无法优化")
	}

	baseURL, apiKey, model, contextLength := cfg.Optimize.BaseURL, cfg.Optimize.APIKey, cfg.Optimize.Model, cfg.Optimize.ContextLength
	if req.UseLLM {
		baseURL, apiKey, model, contextLength = cfg.LLM.BaseURL, cfg.LLM.APIKey, cfg.LLM.Model, cfg.LLM.ContextLength
	}

	cm, err := openai.NewChatModel(ctx, &openai.ChatModelConfig{
		BaseURL: baseURL,
		APIKey:  apiKey,
		Model:   model,
		Timeout: chatTimeout,
	})
	if err != nil {
		return nil, fmt.Errorf("初始化文本模型失败: %w", err)
	}

	msgs := []*schema.Message{
		schema.SystemMessage(req.Prompt),
		schema.UserMessage(truncate(req.Article, contextLength)),
	}
	return optimizeWith(ctx, cm, msgs)
}

// optimizeWith 收窄依赖，便于测试时不联网。
func optimizeWith(ctx context.Context, cm chatGenerator, msgs []*schema.Message) (*OptimizeResult, error) {
	msg, err := withRetry(ctx, func() (*schema.Message, error) { return cm.Generate(ctx, msgs) })
	if err != nil {
		return nil, fmt.Errorf("文本优化模型调用失败: %w", err)
	}
	text := parseOptimizeText(msg.Content)
	if text == "" {
		return nil, errors.New("文本优化模型没有返回可用的正文")
	}
	return &OptimizeResult{Text: text}, nil
}

// parseOptimizeText 取模型返回 JSON 里的 text。
// 解析不出来时整段保留，宁可让用户多删几行，也不静默丢内容。
func parseOptimizeText(raw string) string {
	s := stripFence(raw)
	if t := jsonText(s); t != "" {
		return t
	}
	// 模型偶尔在 JSON 前后夹一句说明：退一步截取最外层花括号再试
	if i, j := strings.Index(s, "{"), strings.LastIndex(s, "}"); i >= 0 && j > i {
		if t := jsonText(s[i : j+1]); t != "" {
			return t
		}
	}
	return s
}

func jsonText(s string) string {
	var v struct {
		Text string `json:"text"`
	}
	if json.Unmarshal([]byte(s), &v) != nil {
		return ""
	}
	return strings.TrimSpace(v.Text)
}

func stripFence(s string) string {
	s = strings.TrimSpace(s)
	if !strings.HasPrefix(s, "```") {
		return s
	}
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[i+1:]
	}
	return strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), "```"))
}
