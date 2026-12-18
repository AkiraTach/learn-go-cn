---
title: 限流与安全收尾
description: 给敏感接口加每 IP 每分钟 10 次的限流，复盘全站的安全防线：参数化查询、归属校验、常量时间比较、Cookie 属性、密钥管理，并指出两处需要生产环境注意的取舍。
---

# 限流与安全收尾

前面八章已经陆续埋下了安全措施：bcrypt、CSRF、状态机、验签。这一章补上最后一块拼图——限流，然后把全站的安全防线系统地复盘一遍，并诚实指出两处取舍。

## 本章目标

- 实现内存限流：每 IP 每路径每分钟 10 次，超限返回 429
- 理解固定窗口限流的简单实现与边界行为
- 复盘全站防线：注入、越权、XSS、CSRF、会话、支付伪造
- 认识两处取舍：`X-Forwarded-For` 的信任边界、限流状态不跨进程

## 限流：固定窗口计数

登录、注册、下单、评价这四个接口是滥用重灾区（撞库、刷单、刷评价），都套了限流中间件。实现是一个带互斥锁的内存计数器：

```go [internal/web/middleware.go]
// RateLimit allows 10 requests per minute per IP per path, in memory.
type rateLimiter struct {
	mu     sync.Mutex
	counts map[string]int
	window time.Time
}

func newRateLimiter() *rateLimiter {
	return &rateLimiter{counts: map[string]int{}, window: time.Now().Truncate(time.Minute)}
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (rl *rateLimiter) allow(key string) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	now := time.Now().Truncate(time.Minute)
	if now.After(rl.window) {
		rl.counts = map[string]int{}
		rl.window = now
	}
	rl.counts[key]++
	return rl.counts[key] <= 10
}

func RateLimit(next http.Handler) http.Handler {
	rl := newRateLimiter()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !rl.allow(clientIP(r) + "|" + r.URL.Path) {
			http.Error(w, "请求太频繁，请稍后再试", http.StatusTooManyRequests)
			return
		}
		next.ServeHTTP(w, r)
	})
}
```

设计要点：

- **固定窗口**：把时间截断到分钟，窗口一过就整表清零。实现极简，代价是窗口边界处可能放行接近两倍流量（59 秒打满 10 次、01 秒又打满 10 次）。对登录防撞库这种场景足够——攻击者的有效速率被压到每分钟 10 次量级，bcrypt 本身的慢哈希再叠一层成本。
- **键是「IP + 路径」**：登录和下单分开计数，正常用户不会因为下单频繁被误伤登录。
- **互斥锁保护 map**：HTTP handler 在多个 goroutine 里并发执行，map 并发读写会直接 panic，`sync.Mutex` 是必须的。临界区只有计数自增，锁持有时间极短。
- **每个 `RateLimit(...)` 调用创建一个独立计数器**（`rl` 在工厂函数里创建、被闭包捕获）。路由注册里 `limited()` 每调用一次就新建一个限流器，各接口互不影响。
- 超限返回 429（Too Many Requests）和中文提示。

路由上套限流的接口有四个。登录和注册在认证区：

```go [internal/web/router.go]
	// Auth.
	mux.HandleFunc("GET /register", h.user.RegisterPage)
	mux.Handle("POST /register", limited(h.user.Register))
	mux.HandleFunc("GET /login", h.user.LoginPage)
	mux.Handle("POST /login", limited(h.user.Login))
	mux.HandleFunc("POST /logout", h.user.Logout)
```

下单在结账区，套了登录加限流两层：

```go [internal/web/router.go]
	mux.Handle("GET /checkout", auth(h.order.CheckoutPage))
	mux.Handle("POST /orders", auth(limited(h.order.CreateOrder)))
```

评价提交同样套了限流：`mux.Handle("POST /reviews", auth(limited(h.review.CreateReview)))`。

登录/注册防撞库和批量注册；下单防刷单占库存（虽然超时会释放，但刷单能让正常用户买不到）；评价防灌水。

## 全站安全防线复盘

把前八章的措施按攻击类型归一遍：

**SQL 注入**：全站 SQL 都是参数化查询，用户输入永远走 `?` 占位符绑定。动态拼 SQL 的地方（列表筛选）只拼固定的片段，参数仍走绑定。搜一遍代码里没有 `fmt.Sprintf` 拼 SQL 的情况。

**越权访问（IDOR）**：订单详情、取消、确认、退款、支付、地址增删，每个用户侧操作都校验 `o.UserID != userID`，非本人一律当不存在（404 或「订单不存在」）。订单号是时间戳加 4 字节随机后缀（32 位熵），不算难猜——真正的防线是归属校验：猜中订单号也只能得到「订单不存在」。随机后缀的作用是让订单号不暴露下单顺序和总量。后台靠角色中间件整体把守。

**XSS**：`html/template` 按上下文自动转义，用户评价、商品标题等所有动态内容都走模板输出，没有一处用 `template.HTML` 绕过转义。评价还有先审后显兜底。

**CSRF**：所有 POST 校验会话绑定的令牌（常量时间比较），Cookie 带 `SameSite=Lax` 做浏览器层兜底。唯一豁免的支付回调靠 HMAC 签名认证。登出是 POST 不是 GET。

**会话安全**：服务端会话、256 位随机 ID、`HttpOnly` 防脚本窃取、登录轮换 ID 防固定攻击、7 天过期、登出即删行。

**密码安全**：bcrypt 慢哈希带盐，登录失败不区分用户是否存在，登录接口限流。

**支付伪造**：回调 HMAC 验签 + 金额双重核对 + 幂等入账。密钥从环境变量来，默认值仅限开发。

**并发正确性**（也算安全的一部分）：库存、优惠券、订单状态、支付入账全部用条件 UPDATE 裁决，竞态下不超卖、不超发、不重复入账。

**慢速攻击**：HTTP 服务设 `ReadHeaderTimeout` 10 秒；优雅关闭时在途请求有 10 秒收尾窗口。

## 两处取舍（生产环境要注意）

**取舍一：`X-Forwarded-For` 的信任。** `clientIP` 优先取 `X-Forwarded-For` 的第一个 IP，目的是在反向代理（Nginx、Cloudflare）后面拿到真实客户端 IP。但如果服务是直连公网、没有可信代理，这个请求头可以被客户端任意伪造——攻击者每次换一个假 IP 就能绕过限流。部署时如果前面有代理，要保证代理会覆盖（而不是追加）这个头，或者只信任代理层写入的值；直连部署时应改成只用 `RemoteAddr`。Cookie 的 `Secure` 判断同样参考了 `X-Forwarded-Proto`，道理相同。

**取舍二：限流状态在内存里。** 进程重启计数清零，多实例部署时每个实例各算各的。对单机单进程的商城完全够用；要多实例扩展，需要把计数挪到共享存储（如 Redis）或网关层。这个取舍换来的是零依赖和实现简单，规模到了再升级不迟。

另外两个上线前必改项：`PAYMENT_SECRET` 不能用默认值 `dev-mock-secret`（默认值写在代码里，等于公开密钥，谁都能伪造支付回调）；`ADMIN_PASSWORD` 要设强密码（管理员账号只在首次启动创建，之后改 env 不生效，改密码要直接改库或删用户重建）。

## 运行验证

限流验证——连打 11 次错误登录：

```bash
B=http://127.0.0.1:8080
csrf() { grep -o 'name="csrf_token" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//'; }

curl -s -c rl.jar $B/login -o l.html
T=$(csrf < l.html)
for i in $(seq 1 11); do
  echo -n "login $i: "
  curl -s -b rl.jar -o /dev/null -w "%{http_code}\n" \
    -d "csrf_token=$T&username=buyer1&password=wrong" $B/login
done
# 预期：前 10 次 303（跳回登录页提示密码错误），第 11 次 429
```

越权验证——用买家 A 的会话访问买家 B 的订单：

```bash
# 注册第二个用户
curl -s -c buyer2.jar $B/register -o r.html
T=$(csrf < r.html)
curl -s -b buyer2.jar -c buyer2.jar -o /dev/null \
  -d "csrf_token=$T&username=buyer2&password=buyer456" $B/register

# buyer2 访问 buyer1 的订单（ON 为 buyer1 的订单号）
curl -s -b buyer2.jar -o /dev/null -w "other's order: %{http_code}\n" "$B/orders/$ON"
# 预期：404

# buyer2 试图取消 buyer1 的订单
curl -s -b buyer2.jar "$B/orders" -o o.html
T=$(csrf < o.html)
curl -s -b buyer2.jar -o /dev/null -w "cancel other's: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T" $B/orders/$ON/cancel
# 预期：303 -> /orders/$ON?err=订单不存在（订单不受影响）
```

注入验证——搜索框里塞 SQL 片段，应当只当普通关键词：

```bash
curl -s "$B/?q=%27%20OR%20%271%27%3D%271" -o /dev/null -w "inject search: %{http_code}\n"
# 预期：200，列表为空（关键词被当作普通字符串匹配，没有注入效果）
```

XSS 验证——发表一条带脚本标签的评价，审核通过后看商品页源码：

```bash
curl -s $B/products/1 | grep -o "&lt;script&gt;" | head -1
# 预期：评价中的 <script> 被转义成 &lt;script&gt; 显示为文本，不会执行
# （需要先用带 <script>alert(1)</script> 的评价走一遍第 7 章的审核流程）
```

## 用到的示例知识点

- [互斥锁](/mutexes)：限流计数器 map 的并发保护
- [时间](/time)：固定窗口的时间截断与过期判断
- [HTTP 服务端](/http-servers)：中间件链与状态码 429 的使用
- [闭包](/closures)：`RateLimit` 工厂捕获独立计数器
- [Map](/maps)：按「IP+路径」计数的哈希表
- [错误处理](/errors)：越权与不存在的统一错误语义
- [日志](/logging)：安全事件（坏签名、金额不一致）的警告日志
- [随机数](/random-numbers)：会话 ID 与令牌的不可预测性
- [SHA256 哈希](/sha256-hashes)：支付签名与密码哈希的区别（快哈希 vs 慢哈希）

## 小结

- 限流是固定窗口内存计数：每 IP 每路径每分钟 10 次，互斥锁保护，超限 429
- 登录、注册、下单、评价四个滥用面套了限流
- 全站防线成体系：参数化查询、归属校验、模板转义、CSRF 令牌、服务端会话、bcrypt、支付验签、条件 UPDATE
- 两处取舍要记清：`X-Forwarded-For` 只在可信代理后才可信；内存限流不跨进程
- 上线前必改：`PAYMENT_SECRET` 和 `ADMIN_PASSWORD` 不能用默认值
