# 枚举

_枚举类型_（enum）是[和类型](https://en.wikipedia.org/wiki/Algebraic_data_type)的一个特例。枚举是一种只有固定数量可能值的类型，每个值都有一个各自不同的名字。Go 没有把枚举作为一种独立的语言特性，但用现有的语言惯用法很容易就能实现枚举。

```go
package main
```

```go
import "fmt"
```

我们的枚举类型 `ServerState` 的底层类型是 `int`。

```go
type ServerState int
```

`ServerState` 的可能值定义为常量。特殊关键字[iota](https://go.dev/ref/spec#Iota) 会自动生成连续的常量值；在这里就是 0、1、2 等等。

```go
const (
	StateIdle ServerState = iota
	StateConnected
	StateError
	StateRetrying
)
```

通过实现 [fmt.Stringer](https://pkg.go.dev/fmt#Stringer) 接口，`ServerState` 的值可以被打印出来或转换成字符串。

如果可能值很多，这样写会变得繁琐。这种情况下可以使用[stringer 工具](https://pkg.go.dev/golang.org/x/tools/cmd/stringer)配合 `go:generate` 来自动化这个过程。更详细的说明见[这篇文章](https://eli.thegreenplace.net/2021/a-comprehensive-guide-to-go-generate)。

```go
var stateName = map[ServerState]string{
	StateIdle:      "idle",
	StateConnected: "connected",
	StateError:     "error",
	StateRetrying:  "retrying",
}
```

```go
func (ss ServerState) String() string {
	return stateName[ss]
}
```

如果我们有一个 `int` 类型的值，不能把它传给 `transition`——编译器会报类型不匹配。这为枚举提供了一定程度的编译期类型安全。

```go
func main() {
	ns := transition(StateIdle)
	fmt.Println(ns)
```

```go
	ns2 := transition(ns)
	fmt.Println(ns2)
}
```

transition 模拟服务器的一次状态迁移；它接收当前状态，返回新状态。

```go
func transition(s ServerState) ServerState {
	switch s {
	case StateIdle:
		return StateConnected
	case StateConnected, StateRetrying:
```

假设我们在这里检查一些条件，来决定下一个状态……

```go
		return StateIdle
	case StateError:
		return StateError
	default:
		panic(fmt.Errorf("unknown state: %s", s))
	}
}
```

## 运行

```sh
$ go run enums.go
connected
idle
```
