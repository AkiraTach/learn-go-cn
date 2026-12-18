// 有时候，我们希望 Go 可以智能的处理 [Unix 信号](https://en.wikipedia.org/wiki/Unix_signal)。
// 例如，我们希望当服务器接收到一个 `SIGTERM` 信号时，能够优雅退出，
// 或者一个命令行工具在接收到一个 `SIGINT` 信号时停止处理输入信息。
// 这里介绍一种使用 context 处理信号的现代方法。

package main

import (
	"context"
	"fmt"
	"os/signal"
	"syscall"
)

func main() {
	// `signal.NotifyContext` 返回一个 context，
	// 当列出的某个信号到达时，这个 context 会被取消。
	ctx, stop := signal.NotifyContext(
		context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// 程序将在这里等待，直到收到配置的某个信号。
	fmt.Println("awaiting signal")
	<-ctx.Done()

	// `context.Cause` 报告 context 被取消的原因。
	// 对于由信号触发的取消，其中包含信号的值。
	fmt.Println()
	fmt.Println(context.Cause(ctx))
	fmt.Println("exiting")
}
