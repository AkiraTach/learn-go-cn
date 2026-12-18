# 递归

Go 支持 &lt;a href="http://zh.wikipedia.org/wiki/%E9%80%92%E5%BD%92_(%E8%AE%A1%E7%AE%97%E6%9C%BA%E7%A7%91%E5%AD%A6)">&lt;em>递归&lt;/em>&lt;/a>。这里是一个经典的示例。

```go
package main
```

```go
import "fmt"
```

`fact` 函数在到达 `fact(0)` 前一直调用自身。

```go
func fact(n int) int {
	if n == 0 {
		return 1
	}
	return n * fact(n-1)
}
```

```go
func main() {
	fmt.Println(fact(7))
```

匿名函数也可以是递归的，但这要求在定义函数之前，用 `var` 显式声明一个变量来存储这个函数。

```go
	var fib func(n int) int
```

```go
	fib = func(n int) int {
		if n < 2 {
			return n
		}
```

由于 `fib` 之前在 `main` 中声明过，因此 Go 知道在这里用 `fib` 调用哪个函数。

```go
		return fib(n-1) + fib(n-2)
	}
```

```go
	fmt.Println(fib(7))
}
```

## 运行

```sh
$ go run recursion.go 
5040
13
```
