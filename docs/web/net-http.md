---
title: "net/http：编写第一个 Web 服务"
description: "用标准库 net/http 搭建 HTTP 服务、处理请求并返回 JSON，然后为处理函数编写测试，并配置生产级超时。"
---

# net/http：编写第一个 Web 服务

> 用标准库 net/http 搭建 HTTP 服务、处理请求并返回 JSON，然后为处理函数编写测试，并配置生产级超时。（入门 · 约 60 分钟）

## 本章目标

- 理解 HTTP 请求与响应的基本组成
- 编写处理函数（handler），并使用 http.ServeMux 注册路由
- 读取查询参数，返回 JSON 响应
- 使用 httptest 测试处理函数
- 为 http.Server 配置超时，避免慢速攻击耗尽资源

## 1. HTTP 基础回顾

- **请求（Request）**：包含方法（GET、POST、PUT、DELETE 等）、路径（如 /api/hello）、查询参数（如 ?name=Go）、请求头与请求体。
- **响应（Response）**：包含状态码（200 成功、404 未找到、500 服务器错误）、响应头（如 Content-Type）与响应体。
- Go 的 net/http 标准库足以构建生产级的 Web 服务，不依赖任何第三方框架；框架只是在此基础上提供额外的便利。

## 2. 第一个 Web 服务

net/http 的核心是**处理函数（handler）**，签名为 `func(w http.ResponseWriter, r *http.Request)`：`w` 用来写响应，`r` 保存请求的全部信息。`http.NewServeMux()` 创建路由器，`mux.HandleFunc` 把路径映射到处理函数上。

## 3. 读取参数与返回 JSON

- 用 `r.URL.Query().Get("name")` 读取查询参数，没有该参数时返回空字符串。
- `w.Header().Set(...)` 设置响应头，必须在写入响应体之前调用。
- `json.NewEncoder(w).Encode(v)` 把结构体编码为 JSON 并直接写入响应。
- 结构体字段的 JSON 名称由标签 `json:"text"` 决定，只有首字母大写（导出）的字段才会被编码。

::: tip Go 1.27 变化
encoding/json 的底层已切换为 v2 实现，速度更快；v1 的 API 与行为保持兼容，但部分错误信息的文本可能变化。
:::

## 4. 完整示例

```go [main.go]
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"
)

type Message struct {
	Text string `json:"text"`
	Time string `json:"time"`
}

// home 处理首页请求。
func home(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	fmt.Fprintln(w, "欢迎来到 Go Web 服务器！试试访问 /api/hello?name=Go")
}

// hello 返回 JSON 格式的问候语。
func hello(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("name")
	if name == "" {
		name = "世界"
	}
	msg := Message{
		Text: "你好, " + name + "!",
		Time: time.Now().Format(time.DateTime),
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if err := json.NewEncoder(w).Encode(msg); err != nil {
		log.Printf("JSON 编码失败: %v", err)
	}
}

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/", home)
	mux.HandleFunc("/api/hello", hello)

	srv := &http.Server{
		Addr:              ":8080",
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second, // 防止慢速请求头攻击
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	log.Println("服务器启动：http://localhost:8080")
	log.Fatal(srv.ListenAndServe())
}
```

```bash
go run .
curl "http://localhost:8080/api/hello?name=Go"
```

::: details curl 的响应（时间会随运行时刻变化）

```text
{"text":"你好, Go!","time":"2026-10-01 12:00:00"}
```

:::

## 5. 为处理函数编写测试

处理函数只是普通的函数，可以直接用 httptest 测试：`httptest.NewRequest` 构造请求，`httptest.NewRecorder` 记录响应，无需启动真实服务器。

```go [main_test.go]
package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHello(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/hello?name=Go", nil)
	rec := httptest.NewRecorder()

	hello(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("状态码 = %d，期望 200", rec.Code)
	}
	var msg Message
	if err := json.NewDecoder(rec.Body).Decode(&msg); err != nil {
		t.Fatalf("解析 JSON 失败: %v", err)
	}
	if msg.Text != "你好, Go!" {
		t.Errorf("Text = %q，期望 %q", msg.Text, "你好, Go!")
	}
}
```

```bash
go test ./...
```

## 6. 生产环境的服务器配置

直接调用 `http.ListenAndServe` 使用的是默认配置，没有任何超时限制，恶意客户端可以故意慢慢发送数据，长期占用连接。因此应当创建 `http.Server` 并显式设置超时：

- `ReadHeaderTimeout`：读取请求头的时限，专门用于防御慢速攻击（Slowloris）。
- `ReadTimeout` / `WriteTimeout`：读取整个请求、写入整个响应的时限。
- `IdleTimeout`：keep-alive 连接空闲多久后关闭。
- `MaxHeaderBytes`：限制请求头的最大字节数（默认 1 MB）。

::: warning 注意
不要在生产代码中直接使用 `http.ListenAndServe(":8080", nil)` 而不设置超时。第 18 章还会介绍如何实现优雅关闭。
:::

## 练习

1. 新增 `/api/time` 路由，返回包含当前时间的 JSON。
2. 让 /api/hello 同时支持 POST 请求：从 JSON 请求体中读取 name（提示：使用 `json.NewDecoder(r.Body).Decode`）。
3. 为 hello 处理函数增加一个测试：没有传入 name 参数时，应返回「你好, 世界!」。

## 小测验

**1. net/http 中处理请求的函数签名是？**

- A. func(req Request)
- B. func(w http.ResponseWriter, r *http.Request)
- C. func(ctx Context)
- D. func(c *gin.Context)

::: details 查看答案

正确答案：**B**。ResponseWriter 用于写响应，*http.Request 用于读取请求信息。

:::

**2. 为什么生产环境应当为 http.Server 设置 ReadHeaderTimeout？**

- A. 让页面加载更快
- B. 防止客户端长时间慢速发送请求头，耗尽服务器连接
- C. 自动启用 HTTPS
- D. 压缩响应体

::: details 查看答案

正确答案：**B**。没有超时限制时，恶意客户端可以长期占用连接，导致正常请求无法被处理。

:::

**3. 在处理函数中，应在什么时候设置响应头？**

- A. 写入响应体之后
- B. 写入响应体之前
- C. 只能在 main 函数中设置
- D. 随时都可以

::: details 查看答案

正确答案：**B**。响应头必须在写入第一个字节的响应体之前设置，否则会被忽略。

:::

## 对应示例

本章用到的 Go by Example 示例：

- [HTTP 服务端](/http-servers)
- [HTTP 客户端](/http-clients)
- [JSON](/json)

## 参考资料

- [标准库 net/http](https://pkg.go.dev/net/http)
- [pkg.go.dev：encoding/json](https://pkg.go.dev/encoding/json)
- [pkg.go.dev：net/http/httptest](https://pkg.go.dev/net/http/httptest)
- [Go 1.27 发布说明](https://go.dev/doc/go1.27)
