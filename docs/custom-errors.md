# 自定义错误

通过实现 `Error()` 方法，我们可以定义自定义错误类型。下面是上面示例的一个变体，它使用一个自定义类型来明确表示参数错误。

```go
package main
```

```go
import (
	"errors"
	"fmt"
)
```

自定义错误类型通常以 "Error" 作为后缀。

```go
type argError struct {
	arg     int
	message string
}
```

给 `argError` 添加这个 `Error` 方法后，它就实现了`error` 接口。

```go
func (e *argError) Error() string {
	return fmt.Sprintf("%d - %s", e.arg, e.message)
}
```

```go
func f(arg int) (int, error) {
	if arg == 42 {
```

返回我们的自定义错误。

```go
		return -1, &argError{arg, "can't work with it"}
	}
	return arg + 3, nil
}
```

```go
func main() {
```

`errors.AsType` 是 `errors.Is` 的一个更高级的版本。它检查给定的错误（或其错误链中的任意错误）是否匹配某个具体的错误类型，并将其转换为该类型的值，同时返回 `true`。如果没有匹配，第二个返回值就是 `false`。

```go
	_, err := f(42)
	if ae, ok := errors.AsType[*argError](err); ok {
		fmt.Println(ae.arg)
		fmt.Println(ae.message)
	} else {
		fmt.Println("err doesn't match argError")
	}
}
```

## 运行

```sh
$ go run custom-errors.go
42
can't work with it
```
