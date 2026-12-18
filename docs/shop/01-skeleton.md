---
title: 项目骨架：模块划分、embed、单二进制
description: 用 Go 标准库搭一个单商家商城的骨架：按业务域拆 internal 包，用 embed 把模板和 SQL 打进二进制，最终产物只有一个可执行文件加一个 SQLite 数据库文件。
---

# 项目骨架：模块划分、embed、单二进制

这一章先把商城的骨架立起来：目录怎么分、程序怎么启动、数据库怎么打开、页面怎么渲染。骨架定得好，后面九章的业务代码就各归其位，不用反复改结构。

整个商城的技术选型刻意收窄：Go 标准库 `net/http` 做 Web 服务（用 Go 1.22 起的 ServeMux 方法路由）、`html/template` 做服务端渲染、`embed` 把模板和静态文件打进二进制、SQLite 存数据（WAL 模式）、`log/slog` 打日志。第三方依赖只有两个：`modernc.org/sqlite`（纯 Go 实现的 SQLite 驱动，不用 cgo）和 `golang.org/x/crypto`（只用其中的 bcrypt）。前端是原生 CSS/JS，没有 npm，没有构建步骤。

## 本章目标

- 理解按业务域划分 `internal/` 包的组织方式，以及包之间如何协作
- 用 `embed` 把模板、静态文件、建表 SQL 打进单个二进制
- 写好 `main`：打开 SQLite、跑迁移、创建管理员、启动 HTTP 服务、优雅关闭
- 用 ServeMux 方法路由注册全部路由，并组装中间件链
- 用 `html/template` 的 layout + content 两段式渲染页面

## 目录结构

```text
go-shop/
├── go.mod
├── assets.go                  # embed 声明：templates、static、migrations
├── cmd/server/main.go         # 进程入口：开库、迁移、组装、监听
├── internal/
│   ├── user/                  # 用户、地址、会话
│   ├── catalog/               # 分类、商品、SKU
│   ├── inventory/             # 库存扣减与恢复
│   ├── cart/                  # 购物车
│   ├── promotion/             # 优惠券
│   ├── order/                 # 下单事务、订单状态机、超时取消
│   ├── payment/               # 支付渠道抽象、回调入账
│   ├── review/                # 商品评价
│   ├── admin/                 # 管理后台
│   └── web/                   # 路由组装、中间件、模板渲染
├── migrations/001_init.sql    # 建表 SQL（启动时执行）
├── templates/                 # html/template 页面
└── static/                    # CSS / JS
```

划分原则是**按业务域切包，每个包主要写自己域的表**。少数只读联表和校验会直接读其他域的表（比如评价包联查 SKU、支付回调查订单），但写入始终回到所属域的函数。`user` 包管 `users`、`addresses`、`sessions` 三张表；`catalog` 管 `categories`、`products`、`skus`；`order` 管 `orders`、`order_items`。跨域协作通过函数调用完成，比如结账时 `order` 包调用 `cart.ListTx` 读购物车、`inventory.DecrementTx` 扣库存、`promotion.UseTx` 核销优惠券——这些函数都接受同一个 `*sql.Tx`，保证它们在同一个事务里执行（第 5 章细讲）。

每个域包内部再分两层：纯数据函数（`CreateUser`、`ListPublished`、`Checkout`）和 HTTP handler（`Register`、`ListPage`）。数据函数不依赖 `http`，可以直接写单元测试；handler 只做参数解析和重定向。`web` 包是唯一的组装点：它 import 所有域包，把 handler 挂到路由上。域包之间不互相 import handler，只 import 数据函数，这样依赖方向是单向的，不会出现循环引用。

`go.mod` 里只有两个直接依赖：

```go [go.mod]
module shop

go 1.26.0

require (
	golang.org/x/crypto v0.62.0
	modernc.org/sqlite v1.64.0
)
```

选 `modernc.org/sqlite` 的关键原因是它纯 Go 实现、不依赖 cgo，`CGO_ENABLED=0 go build` 就能产出静态二进制，交叉编译和塞进 `scratch` 镜像都毫无压力（第 10 章部署时会用到）。

## embed：把资源打进二进制

商城的全部静态资源——模板、CSS/JS、建表 SQL——都通过一个三行的文件打包进二进制：

```go [assets.go]
package shop

import "embed"

//go:embed templates static migrations
var Assets embed.FS
```

`//go:embed` 指令把三个目录的内容编译进程序，`Assets` 是一个 `embed.FS`（实现了 `fs.FS` 接口）。好处是部署时只需要拷贝一个二进制文件，不存在「模板目录忘了上传」「工作目录不对找不到文件」这类问题。根包 `shop` 只有一个 `Assets` 变量，`cmd/server/main.go` 用它读迁移 SQL，`web` 包用它解析模板和提供静态文件。

## main：启动顺序

`main` 函数做五件事：开库 → 跑迁移 → 确保管理员存在 → 启动超时取消协程 → 组装路由并监听。先看开库部分：

```go [cmd/server/main.go]
	dbPath := envOr("SHOP_DB", "shop.db")
	db, err := sql.Open("sqlite", "file:"+dbPath+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)")
	if err != nil {
		slog.Error("open db", "err", err)
		os.Exit(1)
	}
	db.SetMaxOpenConns(1)
	defer db.Close()

	migration, err := shop.Assets.ReadFile("migrations/001_init.sql")
	if err != nil {
		slog.Error("read migration", "err", err)
		os.Exit(1)
	}
	if _, err := db.Exec(string(migration)); err != nil {
		slog.Error("run migration", "err", err)
		os.Exit(1)
	}
```

几个细节值得注意：

- DSN 里带了三个 pragma：`busy_timeout(5000)` 让写锁冲突时等待 5 秒而不是立刻报错；`journal_mode(WAL)` 开启预写日志，读写可以并发；`foreign_keys(1)` 打开外键约束（SQLite 默认关着）。
- `db.SetMaxOpenConns(1)` 把连接池限制为单连接。SQLite 同一时刻只能有一个写事务，单连接让所有写操作天然串行化，消除了 `database is locked` 错误。商城这种量级，单连接写完全够用，而且它让后面的库存扣减逻辑更简单（第 3 章会看到，条件 UPDATE 在单连接下依然是必需的，因为读-写之间仍有竞态窗口）。
- 迁移 SQL 里每条建表语句都带 `IF NOT EXISTS`，所以每次启动都执行一遍是安全的，空库自动建表，老库直接跳过。没有引入迁移框架——单文件 SQL 加幂等语句对这个规模足够。

然后是管理员创建和服务启动：

```go [cmd/server/main.go]
	if err := user.EnsureAdmin(db, os.Getenv("ADMIN_USERNAME"), os.Getenv("ADMIN_PASSWORD")); err != nil {
		slog.Error("ensure admin", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	order.StartTimeoutLoop(ctx, db)

	handler, err := web.NewRouter(db, shop.Assets)
	if err != nil {
		slog.Error("build router", "err", err)
		os.Exit(1)
	}
	addr := ":" + envOr("PORT", "8080")
	server := &http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdownCtx)
	}()
	slog.Info("shop listening", "addr", addr, "db", dbPath)
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		slog.Error("serve", "err", err)
		os.Exit(1)
	}
```

- `EnsureAdmin` 只在同名用户不存在时创建管理员（第 2 章细讲），所以每次启动都调用是安全的。
- `signal.NotifyContext` 把 SIGINT/SIGTERM 转成 context 取消信号：超时取消协程靠它退出，HTTP 服务靠它触发 `Shutdown`——`Shutdown` 会等在途请求处理完再返回（最多等 10 秒），部署重启时不会掐断正在结账的用户。
- `ReadHeaderTimeout: 10 * time.Second` 防慢速请求头攻击，代价一行代码。

## 路由组装：ServeMux 方法路由

`web.NewRouter` 是全站唯一的组装点：构造各域 handler、注册路由、挂静态文件、套中间件。

```go [internal/web/router.go]
	mux := http.NewServeMux()
	h := &handlers{user: userH, catalog: catalogH, cart: cartH, order: orderH, payment: paymentH, review: reviewH, admin: adminH}
	h.registerPublic(mux)
	h.registerAdmin(mux)

	staticFS, err := fs.Sub(assets, "static")
	if err != nil {
		return nil, err
	}
	mux.Handle("GET /static/", http.StripPrefix("/static/", http.FileServerFS(staticFS)))

	return SessionMiddleware(db)(CSRFMiddleware(mux)), nil
```

Go 1.22 起 ServeMux 支持方法路由和路径参数，`GET /products/{id}` 这种写法直接可用，handler 里用 `r.PathValue("id")` 取参数，不再需要第三方路由器。注册代码把鉴权要求写在路由旁边，一眼能看清每个接口的权限：

```go [internal/web/router.go]
	// Cart.
	mux.Handle("GET /cart", auth(h.cart.Page))
	mux.Handle("POST /cart/add", auth(h.cart.AddItem))
	mux.Handle("POST /cart/update", auth(h.cart.UpdateItem))
	mux.Handle("POST /cart/remove", auth(h.cart.RemoveItem))

	// Checkout and orders.
	mux.Handle("GET /checkout", auth(h.order.CheckoutPage))
	mux.Handle("POST /orders", auth(limited(h.order.CreateOrder)))
	mux.Handle("GET /orders", auth(h.order.MyOrders))
	mux.Handle("GET /orders/{order_no}", auth(h.order.OrderDetail))
```

`auth` 是登录校验中间件，`limited` 是限流中间件（第 9 章）。注意下单接口 `POST /orders` 同时套了两层：先登录、再限流。最外层还有两层全局中间件：`SessionMiddleware` 负责加载/创建会话并把当前用户塞进 context，`CSRFMiddleware` 校验所有 POST 的表单令牌。中间件的嵌套顺序是会话在外、CSRF 在内——CSRF 校验需要先拿到会话里的令牌。

静态文件用 `fs.Sub` 从 embed 文件系统里切出 `static` 子目录，再用 `http.FileServerFS` 提供服务，全程不碰磁盘。

## 模板渲染：layout + content

页面渲染用 `html/template` 的两段式：一个 `layout.html` 定义页头页脚和导航，每个页面模板用 <code v-pre>{{define "content"}}</code> 填充中间部分。渲染器在启动时把每个页面和 layout 一起解析好缓存起来：

```go [internal/web/render.go]
	pages := make(map[string]*template.Template, len(pageNames))
	for _, name := range pageNames {
		t, err := template.New("layout.html").Funcs(funcs).ParseFS(assets, "templates/layout.html", "templates/"+name)
		if err != nil {
			return nil, fmt.Errorf("parse %s: %w", name, err)
		}
		pages[name] = t
	}
	return &Renderer{pages: pages}, nil
```

`ParseFS` 直接从 embed 文件系统读模板。每个页面单独建一个 `template.Template`（都以 layout 为根），避免不同页面的 `content` 定义互相覆盖。模板函数在 `funcs` 里注册：`money` 把分格式化成 `¥129.00`，`fmtTime` 把 Unix 时间戳格式化成日期，`statusLabel` 把订单状态码翻译成中文，`stars` 生成评价星星。

`Render` 方法统一注入每个页面都需要的公共数据：

```go [internal/web/render.go]
	data["User"] = user.CurrentUser(r)
	if s := user.SessionFrom(r); s != nil {
		data["CSRF"] = s.CSRFToken
	}
	if _, exists := data["Error"]; !exists {
		data["Error"] = r.URL.Query().Get("err")
	}
	if _, exists := data["Notice"]; !exists {
		data["Notice"] = r.URL.Query().Get("notice")
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if err := t.ExecuteTemplate(w, "layout.html", data); err != nil {
		slog.Error("render", "page", page, "err", err)
	}
```

`User` 让导航栏知道登录状态，`CSRF` 让每个表单都能带上令牌隐藏域，`Error`/`Notice` 从 URL 查询参数读取——handler 出错时重定向到 `路径?err=消息`，页面顶部就显示出来。这是服务端渲染应用里简单可靠的「闪存消息」做法。

`html/template` 会按上下文自动转义输出（HTML 文本、属性、URL 各有规则），用户评价这类用户输入内容直接 <code v-pre>{{.Body}}</code> 输出也不会变成 XSS。第 7 章评价审核时还会提到这层防护。

## 数据库表一览

`migrations/001_init.sql` 一共建 14 张表。先看订单表，后面几章会反复用到：

```sql [migrations/001_init.sql]
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('pending_payment','paid','shipped','completed','cancelled','refunding','refunded')),
  total_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  shipping_cents INTEGER NOT NULL DEFAULT 0,
  pay_cents INTEGER NOT NULL,
  address_snapshot TEXT NOT NULL,
  coupon_id INTEGER REFERENCES coupons(id),
  expires_at INTEGER NOT NULL,
  paid_at INTEGER,
  shipped_at INTEGER,
  completed_at INTEGER,
  created_at INTEGER NOT NULL,
  tracking_no TEXT NOT NULL DEFAULT '',
  refund_reason TEXT NOT NULL DEFAULT ''
);
```

几个贯穿全站的约定：

- **金额一律用整数分**（`total_cents`、`pay_cents`），不用浮点。浮点算钱会积累误差，整数分加减永远精确。后台输入「元」时用字符串解析成整数分（第 8 章）。
- **时间一律用 Unix 秒**（`created_at`、`expires_at`），展示时才格式化。比较过期、算超时都是一次整数比较。
- **状态用 CHECK 约束兜底**：`status` 只能取枚举内的值，应用层状态机再严密，数据库层也有一道防线。
- **快照字段**：`address_snapshot` 存下单时的收货地址文本，`order_items` 里存商品标题、规格、单价的快照。商品改名改价、用户改地址，都不影响历史订单——订单是成交那一刻的事实记录。

## 运行验证

在仓库根目录启动（首次启动带上管理员环境变量）：

```bash
ADMIN_USERNAME=admin ADMIN_PASSWORD=admin123 PAYMENT_SECRET=test-secret go run ./cmd/server
```

预期日志输出一行 `shop listening addr=:8080 db=shop.db`，当前目录生成 `shop.db`（以及 WAL 模式的 `shop.db-wal`、`shop.db-shm`）。另开一个终端验证：

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/
# 预期：200

curl -s http://127.0.0.1:8080/ | grep -o "<title>[^<]*</title>"
# 预期：<title>商品列表 - 商城</title>
```

用 Python 的 sqlite3 模块确认 14 张表都建好了：

```bash
python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print([r[0] for r in db.execute(\"SELECT name FROM sqlite_master WHERE type='table' ORDER BY name\")])
print(db.execute('SELECT username, role FROM users').fetchall())
"
# 预期：14 张表（addresses、audit_logs、carts、categories、coupons、order_items、
# orders、payments、products、refunds、reviews、sessions、skus、users），
# users 里有一行 ('admin', 'admin')
```

最后按 Ctrl+C 停掉服务，进程应立即干净退出（优雅关闭生效）；再次启动时管理员不会重复创建，日志里没有 `admin created`。

## 用到的示例知识点

- [HTTP 服务端](/http-servers)：`http.Server`、`ListenAndServe` 与处理函数的组织方式
- [Embed 指令](/embed-directive)：`//go:embed` 把文件打进二进制
- [文本模板](/text-templates)：模板的定义与执行（商城用的是带自动转义的 `html/template`）
- [上下文](/context)：`signal.NotifyContext` 与请求 context 传值
- [信号](/signals)：监听 SIGINT/SIGTERM 做优雅关闭
- [日志](/logging)：`log/slog` 结构化日志
- [结构体](/structs)：各域的数据类型定义
- [接口](/interfaces)：`fs.FS`、`http.Handler` 等接口的运用
- [错误处理](/errors)：启动失败时记录日志并退出
- [文件路径](/file-paths)：数据库文件路径的组装

## 小结

- 按业务域拆包、每包只碰自己的表、跨域协作走带 `*sql.Tx` 的函数调用，是这个商城可维护性的根基
- `embed` 让部署产物收敛为「一个二进制 + 一个数据库文件」，模板、静态文件、SQL 全部内置
- SQLite 开 WAL、设 `busy_timeout`、连接池限单连接，写操作天然串行
- ServeMux 方法路由 + 路径参数足够支撑全部路由，鉴权和限流以中间件形式写在注册处
- 金额用整数分、时间用 Unix 秒、订单存快照——这三个约定从第一章贯穿到最后一章
