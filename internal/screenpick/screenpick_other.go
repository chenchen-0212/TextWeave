//go:build !windows

// Package screenpick 在非 Windows 平台暂未实现屏幕取色。
package screenpick

import "errors"

// Pick 返回错误，前端会提示改用手动输入色值。
func Pick() (string, error) {
	return "", errors.New("当前平台不支持屏幕取色")
}
