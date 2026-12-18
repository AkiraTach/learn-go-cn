# HTTP 客户端

Go 标准库的 `net/http` 包为 HTTP 客户端和服务端提供了出色的支持。在这个例子中，我们将使用它发送简单的 HTTP 请求。

```go
package main
```

```go
import (
	"bufio"
	"fmt"
	"net/http"
)
```

```go
func main() {
```

向服务端发送一个 HTTP GET 请求。`http.Get` 是创建 `http.Client` 对象并调用其 `Get` 方法的快捷方式。它使用了 `http.DefaultClient` 对象及其默认设置。

```go
	resp, err := http.Get("https://gobyexample.com")
	if err != nil {
		panic(err)
	}
	defer resp.Body.Close()
```

打印 HTTP response 状态.

```go
	fmt.Println("Response status:", resp.Status)
```

打印 response body 前面 5 行的内容。

```go
	scanner := bufio.NewScanner(resp.Body)
	for i := 0; scanner.Scan() && i < 5; i++ {
		fmt.Println(scanner.Text())
	}
```

```go
	if err := scanner.Err(); err != nil {
		panic(err)
	}
}
```

## 运行

```sh
$ go run http-clients.go
Response status: 200 OK
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Go by Example</title>
```

## 进阶

- [Web 实战：net/http 第一个 Web 服务](/web/net-http)：请求与响应的完整图景
