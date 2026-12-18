# 变量

在 Go 中，_变量_ 需要显式声明，并且在函数调用等情况下，编译器会检查其类型的正确性。

```go
package main
```

```go
import "fmt"
```

```go
func main() {
```

`var` 声明 1 个或者多个变量。

```go
	var a = "initial"
	fmt.Println(a)
```

你可以一次性声明多个变量。

```go
	var b, c int = 1, 2
	fmt.Println(b, c)
```

Go 会自动推断已经有初始值的变量的类型。

```go
	var d = true
	fmt.Println(d)
```

声明后却没有给出对应的初始值时，变量将会初始化为 _零值_ 。例如，`int` 的零值是 `0`。

```go
	var e int
	fmt.Println(e)
```

`:=` 语法是声明并初始化变量的简写，例如 `var f string = "short"` 可以简写为下面这样。

```go
	f := "apple"
	fmt.Println(f)
}
```

## 运行

```sh
$ go run variables.go
initial
1 2
true
0
apple
```
