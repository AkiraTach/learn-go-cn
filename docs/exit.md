# 退出

使用 `os.Exit` 可以立即以给定的状态退出程序。

```go
package main
```

```go
import (
	"fmt"
	"os"
)
```

```go
func main() {
```

当使用 `os.Exit` 时 `defer` 将_不会_ 被执行，所以这里的 `fmt.Println` 将永远不会被调用。

```go
	defer fmt.Println("!")
```

退出并且退出状态为 3。

```go
	os.Exit(3)
}
```

注意，不像例如 C 语言，Go 不使用在 `main` 中返回一个整数来指明退出状态。如果你想以非零状态退出，那么你就要使用 `os.Exit`。

## 运行

如果你使用 `go run` 来运行 `exit.go`，那么退出状态将会被 `go` 捕获并打印。

```sh
$ go run exit.go
exit status 3
```

通过编译并执行一个二进制文件的方式，你可以在终端中查看退出状态。

```sh
$ go build exit.go
$ ./exit
$ echo $?
3
```

注意，程序中的 `!` 永远不会被打印出来。

## 进阶

- [Web 实战：构建、部署与优雅关闭](/web/deployment)：进程退出的正确姿势
