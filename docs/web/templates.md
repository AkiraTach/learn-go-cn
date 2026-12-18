---
title: "html/template：模板与自动转义"
description: "用 html/template 生成安全的网页：掌握模板语法、布局复用、embed 嵌入模板文件，并理解上下文自动转义。"
---

# html/template：模板与自动转义

> 用 html/template 生成安全的网页：掌握模板语法、布局复用、embed 嵌入模板文件，并理解上下文自动转义。（进阶 · 约 60 分钟）

## 本章目标

- 区分 text/template 与 html/template，理解自动转义的作用
- 使用 <code v-pre>{{ }}</code> 中的变量、条件、循环与管道
- 使用 define、template 组织布局与复用片段
- 使用 embed 嵌入模板文件，并用 template.Must 在启动时检查语法
- 识别 template.HTML 等会绕过转义的危险用法

## 1. text/template 与 html/template

Go 有两个模板包：`text/template` 用于生成任意文本；`html/template` 专门用于生成 HTML。它会根据输出位置（HTML 正文、属性、JavaScript、CSS 或 URL）**自动转义**数据，有效防止 XSS（跨站脚本）攻击。生成网页时应始终使用 html/template。

## 2. 模板语法速查

| 语法 | 含义 |
| --- | --- |
| <code v-pre>{{.Name}}</code> | 输出当前数据的 Name 字段（自动转义） |
| <code v-pre>{{if .InStock}}…<code v-pre>{{else}}</code>…<code v-pre>{{end}}</code></code> | 条件判断 |
| <code v-pre>{{range $i, $p := .Products}}…<code v-pre>{{else}}</code>…<code v-pre>{{end}}</code></code> | 遍历切片；集合为空时执行 else 分支 |
| <code v-pre>{{with .User}}<code v-pre>{{.Name}}</code><code v-pre>{{end}}</code></code> | 值非空时才进入该上下文，减少重复书写 |
| <code v-pre>{{define "name"}}…<code v-pre>{{end}}</code></code> | 定义一个命名模板 |
| <code v-pre>{{template "name" .}}</code> | 引用命名模板，并把当前数据传给它 |
| <code v-pre>{{block "name" .}}默认内容<code v-pre>{{end}}</code></code> | 定义可以被覆盖的模板块，相当于 define 加 template 的简写 |
| <code v-pre>{{.Price \| printf "%.2f"}}</code> | 管道：把左边的值作为最后一个参数传给函数 |
| <code v-pre>{{- ... -}}</code> | 去掉前后的空白字符，让输出的 HTML 更整洁 |

## 3. 完整示例：布局与商品列表

下面的程序用 `embed` 把模板文件打包进可执行文件，用 `template.Must` 在启动时检查模板语法，并采用「布局 + 内容」的组织方式：layout.html 定义页面骨架，products.html 提供 content 片段。

```go [main.go]
package main

import (
	"bytes"
	"embed"
	"fmt"
	"html/template"
	"log"
	"net/http"
	"strings"
	"time"
)

//go:embed templates/*.html
var templateFS embed.FS

type Product struct {
	Name    string
	Price   float64
	InStock bool
}

type PageData struct {
	Title    string
	Now      time.Time
	Comment  string
	Products []Product
}

// tmpl 在程序启动时解析全部模板；语法错误会直接 panic，尽早暴露问题。
var tmpl = template.Must(
	template.New("root").
		Funcs(template.FuncMap{
			"upper": strings.ToUpper,
			"yuan":  func(f float64) string { return fmt.Sprintf("¥%.2f", f) },
			"inc":   func(i int) int { return i + 1 },
		}).
		ParseFS(templateFS, "templates/*.html"),
)

func productsPage(w http.ResponseWriter, r *http.Request) {
	data := PageData{
		Title:   "商品列表",
		Now:     time.Now(),
		Comment: r.URL.Query().Get("msg"), // 用户输入：模板会自动转义
		Products: []Product{
			{Name: "Go 语言实战", Price: 59.9, InStock: true},
			{Name: "机械键盘", Price: 399, InStock: false},
		},
	}

	// 先渲染到缓冲区：出错时可以返回完整的错误页，而不是半截 HTML
	var buf bytes.Buffer
	if err := tmpl.ExecuteTemplate(&buf, "layout", data); err != nil {
		log.Printf("模板渲染失败: %v", err)
		http.Error(w, "页面渲染失败", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	buf.WriteTo(w)
}

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /products", productsPage)
	log.Println("打开 http://localhost:8080/products?msg=欢迎")
	log.Fatal(http.ListenAndServe(":8080", mux))
}
```

```html [templates/layout.html]
{{define "layout"}}
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>{{.Title}}</title>
</head>
<body>
  <h1>{{.Title | upper}}</h1>
  <main>{{template "content" .}}</main>
  <footer>生成时间：{{.Now.Format "2006-01-02 15:04"}}</footer>
</body>
</html>
{{end}}
```

```html [templates/products.html]
{{define "content"}}
<p>用户留言：{{.Comment}}</p>
<ul>
{{- range $i, $p := .Products}}
  <li>{{inc $i}}. {{$p.Name}} — {{yuan $p.Price}}{{if $p.InStock}}（有货）{{else}}（缺货）{{end}}</li>
{{- else}}
  <li>暂无商品</li>
{{- end}}
</ul>
{{end}}
```

::: details 访问 /products?msg=欢迎 得到的 HTML 片段（节选）

```text
<p>用户留言：欢迎</p>
<ul>
  <li>1. Go 语言实战 — ¥59.90（有货）</li>
  <li>2. 机械键盘 — ¥399.00（缺货）</li>
</ul>
```

:::

::: tip block 的用法
<code v-pre>{{block "content" .}}默认内容<code v-pre>{{end}}</code></code> 相当于先定义一个名为 content 的默认模板，再用 template 引用它。另一个文件中如果用 define 重新定义了同名模板，就会覆盖默认内容，这是实现页面模板继承的常用方式。
:::

## 4. 自动转义与安全

- 访问 `/products?msg=&lt;script>alert(1)&lt;/script>`，输出的 HTML 会变成 `&lt;script&gt;alert(1)&lt;/script&gt;`，浏览器只会把它当作文本显示，不会执行脚本。
- 属性、JavaScript、CSS 与 URL 中的数据也会按各自的规则转义，因此模板会根据输出位置选择不同的转义方式。
- 把用户数据作为普通字段传入模板，而不是自己拼接字符串，是保持安全的基本原则。

::: warning 注意
`template.HTML`、`template.JS`、`template.URL` 等类型会告诉模板「这段内容是可信的」，从而跳过转义。千万不要把用户输入转换成这些类型后再输出，否则会重新引入 XSS 漏洞。第 16 章会详细讨论。
:::

## 5. 渲染前先写入缓冲区

模板执行时如果中途出错，前面已经写入响应的内容无法撤回，用户会看到半截页面。示例中先把结果渲染到 `bytes.Buffer`，成功后再一次性写入 ResponseWriter，这是更稳妥的做法。

## 练习

1. 为 PageData 增加一个 `Tags []string` 字段，在模板中用 range 显示标签，为空时显示「暂无标签」。
2. 新增 `templates/about.html`，让它通过 <code v-pre>{{define "content"}}</code> 复用 layout 布局，并增加一个 /about 路由。
3. 访问 `/products?msg=&lt;img src=x onerror=alert(1)>`，观察输出的 HTML 是否被转义。

## 小测验

**1. 生成网页时，应使用哪个标准库包？**

- A. text/template
- B. html/template
- C. strings
- D. encoding/xml

::: details 查看答案

正确答案：**B**。html/template 会根据输出位置自动转义内容，可以防止 XSS 攻击。

:::

**2. range 遍历的集合为空时，如何输出备用内容？**

- A. 用 <code v-pre>{{if}}</code> 包住 range
- B. 在 range 中使用 <code v-pre>{{else}}</code> 分支
- C. 使用 <code v-pre>{{default}}</code>
- D. 无法实现

::: details 查看答案

正确答案：**B**。range 后面可以接 <code v-pre>{{else}}</code>，集合为空时执行该分支。

:::

**3. 下列哪种做法最可能引入 XSS 漏洞？**

- A. 把用户输入作为普通字符串字段传入模板
- B. 把用户输入转换为 template.HTML 后直接输出
- C. 用 template.Must 检查模板语法
- D. 先渲染到 bytes.Buffer 再写入响应

::: details 查看答案

正确答案：**B**。template.HTML 会跳过转义。对用户可控的内容使用它，等于直接输出了未经过滤的 HTML。

:::

## 对应示例

本章用到的 Go by Example 示例：

- [文本模板](/text-templates)

## 参考资料

- [标准库 html/template](https://pkg.go.dev/html/template)
- [pkg.go.dev：text/template（模板语法）](https://pkg.go.dev/text/template)
- [pkg.go.dev：embed（嵌入文件）](https://pkg.go.dev/embed)
- [Go 安全最佳实践](https://go.dev/doc/security/best-practices)
