# 多返回值

Go 原生支持 _多返回值_。这个特性在 Go 语言中经常用到，例如用来同时返回一个函数的结果和错误信息。

```go
package main
```

```go
import "fmt"
```

`(int, int)` 在这个函数中标志着这个函数返回 2 个 `int`。

```go
func vals() (int, int) {
	return 3, 7
}
```

```go
func main() {
```

这里我们通过 _多赋值_ 操作来使用这两个不同的返回值。

```go
	a, b := vals()
	fmt.Println(a)
	fmt.Println(b)
```

如果你仅仅需要返回值的一部分的话，你可以使用空白标识符 `_`。

```go
	_, c := vals()
	fmt.Println(c)
}
```

## 运行

```sh
$ go run multiple-return-values.go
3
7
7
```

我们接下来要学习的是 Go 函数另一个很好的特性：变参函数。
