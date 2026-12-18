// 想要等待多个协程完成，我们可以使用 *wait group* 。

package main

import (
	"fmt"
	"sync"
	"time"
)

// 每个协程都会运行该函数。
func worker(id int) {
	fmt.Printf("Worker %d starting\n", id)

	// 睡眠一秒钟，以此来模拟耗时的任务。
	time.Sleep(time.Second)
	fmt.Printf("Worker %d done\n", id)
}

func main() {

	// 这个 WaitGroup 用于等待这里启动的所有协程完成。
	// 注意：如果 WaitGroup 显式传递到函数中，则应使用 *指针* 。
	var wg sync.WaitGroup

	// 使用 `WaitGroup.Go` 启动几个协程。
	for i := 1; i <= 5; i++ {
		wg.Go(func() {
			worker(i)
		})
	}

	// 阻塞，直到 `wg` 启动的所有协程都完成。
	// 当协程调用的函数返回时，该协程就完成了。
	wg.Wait()

	// 请注意，WaitGroup 这种使用方式没有直观的办法传递来自 worker 的错误。
	// 更高级的用例，请参见 [errgroup package](https://pkg.go.dev/golang.org/x/sync/errgroup)
}
