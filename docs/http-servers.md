# HTTP 服务端

使用 `net/http` 包，我们可以轻松实现一个简单的 HTTP 服务器。

```go
package main
```

```go
import (
	"fmt"
	"net/http"
)
```

*handlers* 是 `net/http` 服务器里面的一个基本概念。handler 对象实现了 `http.Handler` 接口。编写 handler 的常见方法是，在具有适当签名的函数上使用 `http.HandlerFunc` 适配器。

```go
func hello(w http.ResponseWriter, req *http.Request) {
```

handler 函数有两个参数，`http.ResponseWriter` 和 `http.Request`。response writer 被用于写入 HTTP 响应数据，这里我们简单的返回 "hello\n"。

```go
	fmt.Fprintf(w, "hello\n")
}
```

```go
func headers(w http.ResponseWriter, req *http.Request) {
```

这个 handler 稍微复杂一点，我们需要读取的 HTTP 请求 header 中的所有内容，并将他们输出至 response body。

```go
	for name, headers := range req.Header {
		for _, h := range headers {
			fmt.Fprintf(w, "%v: %v\n", name, h)
		}
	}
}
```

```go
func main() {
```

使用 `http.HandleFunc` 函数，可以方便的将我们的 handler 注册到服务器路由。它是 `net/http` 包中的默认路由，接受一个函数作为参数。

```go
	http.HandleFunc("/hello", hello)
	http.HandleFunc("/headers", headers)
```

最后，我们调用 `ListenAndServe` 并带上端口和 handler。nil 表示使用我们刚刚设置的默认路由器。

```go
	http.ListenAndServe(":8090", nil)
}
```

## 运行

后台运行服务器。

```sh
$ go run http-servers.go &
```

访问 `/hello` 路由。

```sh
$ curl localhost:8090/hello
hello
```

## 现代写法

上面的写法是入门演示：能跑，但离生产可用还差几步。同一组 handler，用现在的标准写法是这样：

```go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func hello(w http.ResponseWriter, req *http.Request) {
	fmt.Fprintf(w, "hello\n")
}

func headers(w http.ResponseWriter, req *http.Request) {
	for name, headers := range req.Header {
		for _, h := range headers {
			fmt.Fprintf(w, "%v: %v\n", name, h)
		}
	}
}

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /hello", hello)
	mux.HandleFunc("GET /headers", headers)

	srv := &http.Server{
		Addr:              ":8090",
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("shutdown: %v", err)
		}
	}()

	log.Printf("listening on %s", srv.Addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("serve: %v", err)
	}
}
```

和入门版的差别有四处：

- **自己持有路由器**：`http.NewServeMux()` 代替包级默认路由。默认路由是全局共享的，任何被 import 的包都能往里注册 handler；自己的 mux 边界清楚，也能直接拿去做测试。
- **方法路由**：模式写成 `"GET /hello"`（Go 1.22 起）。路径对但方法不对的请求自动返回 405，不用在 handler 里手动检查 `req.Method`。路径参数（如 `"GET /users/{id}"` 配 `req.PathValue("id")`）也来自同一次增强。
- **显式超时**：`http.ListenAndServe` 内部建的 Server 四个超时全是零值，零值意味着永不超时——一个慢慢滴请求头的客户端就能长期占着连接（Slowloris 攻击）。把四个超时写出来：`ReadHeaderTimeout` 管请求头，`ReadTimeout` 管整个请求（含请求体），`WriteTimeout` 管响应写出，`IdleTimeout` 管 keep-alive 空闲连接。
- **优雅停机与错误处理**：`signal.NotifyContext` 监听 Ctrl+C 和 SIGTERM，收到信号后 `srv.Shutdown` 先停止接受新连接，再等在途请求处理完才退出；`ListenAndServe` 的返回值要检查，正常停机返回的是 `http.ErrServerClosed`，不算错误。

## 进阶

- [Web 实战：net/http 第一个 Web 服务](/web/net-http)：处理函数、JSON 响应与生产级超时
- [Web 实战：Go 1.22 路由增强](/web/routing)：方法路由与路径参数
