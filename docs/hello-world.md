# Hello World

我们的第一个程序将打印传说中的“hello world”，右边是完整的程序代码。

```go
package main
```

```go
import "fmt"
```

```go
func main() {
	fmt.Println("hello world")
}
```

## 运行

要运行这个程序，先将将代码放到名为 `hello-world.go`的文件中，然后执行 `go run`。

```sh
$ go run hello-world.go
hello world
```

如果我们想将程序编译成二进制文件（Windows 平台是 .exe 可执行文件），可以通过 `go build` 来达到目的。

```sh
$ go build hello-world.go
$ ls
hello-world	hello-world.go
```

然后我们可以直接运行这个二进制文件。

```sh
$ ./hello-world
hello world
```

现在我们可以运行和编译基础的 Go 程序了，让我们开始学习更多关于这门语言的知识吧。
