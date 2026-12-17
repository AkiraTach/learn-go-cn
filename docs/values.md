# 值

Go 拥有多种值类型，包括字符串、整型、浮点型、布尔型等。下面是一些基础的例子。

```go
package main
```

```go
import "fmt"
```

```go
func main() {
```

字符串可以通过 `+` 连接。

```go
	fmt.Println("go" + "lang")
```

整数和浮点数

```go
	fmt.Println("1+1 =", 1+1)
	fmt.Println("7.0/3.0 =", 7.0/3.0)
```

布尔型，以及常见的布尔操作。

```go
	fmt.Println(true && false)
	fmt.Println(true || false)
	fmt.Println(!true)
}
```

## 运行

```sh
$ go run values.go
golang
1+1 = 2
7.0/3.0 = 2.3333333333333335
false
true
false
```
