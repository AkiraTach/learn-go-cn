# 错误处理

符合 Go 语言习惯的做法是使用一个独立、明确的返回值来传递错误信息。这与 Java、Python、Ruby 使用的异常（exception）以及在 C 语言中有时用到的重载 (overloaded) 的单返回/错误值有着明显的不同。Go 语言的处理方式能清楚的知道哪个函数返回了错误，并使用跟其他（无异常处理的）语言类似的方式来处理错误。

更多细节见 [errors 包文档](https://pkg.go.dev/errors)和[这篇博客文章](https://go.dev/blog/go1.13-errors)。

```go
package main
```

```go
import (
	"errors"
	"fmt"
)
```

按照惯例，错误通常是最后一个返回值并且是 `error` 类型，它是一个内建的接口。

```go
func f(arg int) (int, error) {
	if arg == 42 {
```

`errors.New` 用给定的错误消息构造一个基本的 `error` 值。

```go
		return -1, errors.New("can't work with 42")
	}
```

返回错误值为 nil 代表没有错误。

```go
	return arg + 3, nil
}
```

哨兵错误（sentinel error）是一个预先声明的变量，用于表示某个特定的错误状态。

```go
var ErrOutOfTea = errors.New("no more tea available")
var ErrPower = errors.New("can't boil water")
```

```go
func makeTea(arg int) error {
	if arg == 2 {
		return ErrOutOfTea
	} else if arg == 4 {
```

我们可以用更高层的错误包装（wrap）错误，以添加上下文信息。最简单的方法是在 `fmt.Errorf` 中使用 `%w` 动词。被包装的错误会形成一条逻辑链（A 包装 B，B 包装 C，等等），可以用 `errors.Is` 和 `errors.AsType` 等函数来查询。

```go
		return fmt.Errorf("making tea: %w", ErrPower)
	}
	return nil
}
```

```go
func main() {
	for _, i := range []int{7, 42} {
```

符合 Go 习惯的做法是在 `if` 行内做错误检查。

```go
		if r, e := f(i); e != nil {
			fmt.Println("f failed:", e)
		} else {
			fmt.Println("f worked:", r)
		}
	}
```

```go
	for i := range 5 {
		if err := makeTea(i); err != nil {
```

`errors.Is` 检查给定的错误（或其链中的任意错误）是否与某个特定的错误值匹配。这在处理被包装或嵌套的错误时特别有用，可以让你在错误链中识别出特定的错误类型或哨兵错误。

```go
			if errors.Is(err, ErrOutOfTea) {
				fmt.Println("We should buy new tea!")
			} else if errors.Is(err, ErrPower) {
				fmt.Println("Now it is dark.")
			} else {
				fmt.Printf("unknown error: %s\n", err)
			}
			continue
		}
```

```go
		fmt.Println("Tea is ready!")
	}
}
```

## 运行

```sh
$ go run errors.go
f worked: 10
f failed: can't work with 42
Tea is ready!
Tea is ready!
We should buy new tea!
Tea is ready!
Now it is dark.
```

## 进阶

- [Web 实战：database/sql](/web/database-sql)：数据库错误的传播与处理
