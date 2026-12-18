// 一般程序会有获取 [Unix 时间](http://zh.wikipedia.org/wiki/UNIX%E6%97%B6%E9%97%B4)
// 的秒数，毫秒数，或者微秒数的需求。来看看如何用 Go 来实现。

package main

import (
	"fmt"
	"time"
)

func main() {

	// 分别使用 `time.Now` 的 `Unix` 和 `UnixNano`，
	// 来获取从 Unix 纪元起，到现在经过的秒数和纳秒数。
	now := time.Now()
	fmt.Println(now)

	fmt.Println(now.Unix())
	fmt.Println(now.UnixMilli())
	fmt.Println(now.UnixNano())

	// 你也可以将 Unix 纪元起的整数秒或者纳秒转化到相应的时间。
	fmt.Println(time.Unix(now.Unix(), 0))
	fmt.Println(time.Unix(0, now.UnixNano()))
}
