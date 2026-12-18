# 生成进程

有时，我们的 Go 程序需要生成其他进程。

```go
package main
```

```go
import (
	"errors"
	"fmt"
	"io"
	"os/exec"
)
```

```go
func main() {
```

我们将从一个简单的命令开始，没有参数或者输入，仅打印一些信息到标准输出流。`exec.Command` 可以帮助我们创建一个对象，来表示这个外部进程。

```go
	dateCmd := exec.Command("date")
```

`.Output` 是另一个帮助函数，常用于处理运行命令、等待命令完成并收集其输出。如果没有错误，`dateOut` 将保存带有日期信息的字节。

```go
	dateOut, err := dateCmd.Output()
	if err != nil {
		panic(err)
	}
	fmt.Println("> date")
	fmt.Println(string(dateOut))
```

`Output` 和 `Command` 的其他方法，在命令执行出问题时（比如路径错误）会返回 `*exec.Error`；如果命令运行了但以非零返回码退出，则返回 `*exec.ExitError`。

```go
	_, err = exec.Command("date", "-x").Output()
	if err != nil {
		if e, ok := errors.AsType[*exec.Error](err); ok {
			fmt.Println("failed executing:", e)
		} else if e, ok := errors.AsType[*exec.ExitError](err); ok {
			exitCode := e.ExitCode()
			fmt.Println("command exit rc =", exitCode)
		} else {
			panic(err)
		}
	}
```

下面我们将看看一个稍复杂的例子，我们将从外部进程的 `stdin` 输入数据并从 `stdout` 收集结果。

```go
	grepCmd := exec.Command("grep", "hello")
```

这里我们明确的获取输入/输出管道，运行这个进程，写入一些输入数据、读取输出结果，最后等待程序运行结束。

```go
	grepIn, _ := grepCmd.StdinPipe()
	grepOut, _ := grepCmd.StdoutPipe()
	grepCmd.Start()
	grepIn.Write([]byte("hello grep\ngoodbye grep"))
	grepIn.Close()
	grepBytes, _ := io.ReadAll(grepOut)
	grepCmd.Wait()
```

上面的例子中，我们忽略了错误检测，当然，你也可以使用常见的 `if err != nil` 方式来进行错误检查。我们只收集了 `StdoutPipe` 的结果，但是你可以使用相同的方法收集 `StderrPipe` 的结果。

```go
	fmt.Println("> grep hello")
	fmt.Println(string(grepBytes))
```

注意，在生成命令时，我们需要提供一个明确描述命令和参数的数组，而不能只传递一个命令行字符串。如果你想使用一个字符串生成一个完整的命令，那么你可以使用 `bash` 命令的 `-c` 选项：

```go
	lsCmd := exec.Command("bash", "-c", "ls -a -l -h")
	lsOut, err := lsCmd.Output()
	if err != nil {
		panic(err)
	}
	fmt.Println("> ls -a -l -h")
	fmt.Println(string(lsOut))
}
```

## 运行

生成的程序返回的输出，和我们直接通过命令行运行这些程序的输出是相同的。

```sh
$ go run spawning-processes.go 
> date
Thu 05 May 2022 10:10:12 PM PDT
```

`date` 没有 `-x` 标志，所以它会以错误消息和非零返回码退出。

```sh
command exit rc = 1
> grep hello
hello grep
```

```sh
> ls -a -l -h
drwxr-xr-x  4 mark 136B Oct 3 16:29 .
drwxr-xr-x 91 mark 3.0K Oct 3 12:50 ..
-rw-r--r--  1 mark 1.3K Oct 3 16:28 spawning-processes.go
```
