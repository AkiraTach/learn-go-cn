---
title: 管理后台与审计日志
description: 后台入口由角色中间件把守，商品、订单、评价、优惠券、用户五类管理都在这里；每个写操作都记一条审计日志，事后可追溯谁在何时改了什么。
---

# 管理后台与审计日志

前台是给买家用的，后台是给商家用的：上架商品、发货、审退款、审评价、发优惠券。这一章讲后台的权限控制、几个核心管理功能，以及贯穿所有写操作的审计日志。

## 本章目标

- 后台路由统一套 `RequireAdmin` 中间件，普通用户返回 403
- 仪表盘指标：今日订单、今日成交额、待发货、待审核评价
- 商品管理：一个表单同时存商品和多行 SKU，价格按元输入、整数分存储
- 金额解析不用浮点：字符串手工解析成整数分
- 审计日志：每个后台写操作记录操作者、动作、目标、细节

## 权限：后台路由一律套管理员中间件

第 1 章看过路由注册，后台部分长这样：

```go [internal/web/router.go]
func (h *handlers) registerAdmin(mux *http.ServeMux) {
	adm := func(fn http.HandlerFunc) http.Handler { return RequireAdmin(fn) }
	mux.Handle("GET /admin", adm(h.admin.Dashboard))
	mux.Handle("GET /admin/products", adm(h.admin.ProductsPage))
	mux.Handle("POST /admin/products", adm(h.admin.SaveProduct))
	mux.Handle("POST /admin/products/{id}/publish", adm(h.admin.PublishProduct))
	mux.Handle("POST /admin/products/{id}/unpublish", adm(h.admin.UnpublishProduct))
	mux.Handle("GET /admin/orders", adm(h.admin.OrdersPage))
	mux.Handle("POST /admin/orders/{id}/ship", adm(h.admin.ShipOrder))
	mux.Handle("POST /admin/orders/{id}/refund-approve", adm(h.admin.ApproveRefund))
	mux.Handle("GET /admin/comments", adm(h.admin.CommentsPage))
	mux.Handle("POST /admin/comments/{id}/approve", adm(h.admin.ApproveComment))
	mux.Handle("POST /admin/comments/{id}/reject", adm(h.admin.RejectComment))
	mux.Handle("GET /admin/users", adm(h.admin.UsersPage))
	mux.Handle("GET /admin/coupons", adm(h.admin.CouponsPage))
	mux.Handle("POST /admin/coupons", adm(h.admin.CreateCoupon))
}
```

`adm` 把每个 handler 包一层 `RequireAdmin`（第 2 章）：未登录跳登录页，已登录但角色不是 `admin` 返回 403。权限判断发生在中间件层，handler 内部不需要再写一遍，也不会漏。写操作全是 POST 且带 CSRF 令牌（全局中间件统一校验），GET 只用于展示页面——刷新页面不会重复提交。

## 仪表盘指标

```go [internal/admin/admin.go]
type Metrics struct {
	TodayOrders    int
	TodayPayCents  int64
	PendingShip    int
	PendingReviews int
}

func (h *Handler) metrics() Metrics {
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
	var m Metrics
	_ = h.DB.QueryRow(`SELECT COUNT(*) FROM orders WHERE created_at>=?`, start).Scan(&m.TodayOrders)
	_ = h.DB.QueryRow(`SELECT COALESCE(SUM(pay_cents),0) FROM orders WHERE paid_at>=?`, start).Scan(&m.TodayPayCents)
	_ = h.DB.QueryRow(`SELECT COUNT(*) FROM orders WHERE status='paid'`).Scan(&m.PendingShip)
	m.PendingReviews, _ = review.PendingCount(h.DB)
	return m
}
```

四个指标四条聚合查询。「今日成交额」按 `paid_at`（支付时间）统计而不是下单时间——成交以钱到账为准。`COALESCE(SUM(...),0)` 处理今天一单没成的 NULL。指标查询的错误被忽略（`_ =`）：仪表盘是展示用途，某个指标查失败显示 0 也比整页 500 好。这是少数可以吞错的地方，业务写入路径绝不能这样。

## 商品管理：一个表单存商品加多行 SKU

商品编辑表单同时包含商品信息和多行 SKU（规格、价格、库存）。保存时先存商品拿到 ID，再逐行存 SKU：

```go [internal/admin/admin.go]
func (h *Handler) saveSKUs(r *http.Request, productID int64) error {
	ids := r.Form["sku_id"]
	specs := r.Form["sku_spec"]
	prices := r.Form["sku_price_yuan"]
	stocks := r.Form["sku_stock"]
	for i := range specs {
		spec := strings.TrimSpace(specs[i])
		if spec == "" {
			continue
		}
		price, err := parseYuanToCents(prices[i])
		if err != nil {
			return fmt.Errorf("SKU「%s」价格不正确", spec)
		}
		stock, err := strconv.Atoi(strings.TrimSpace(stocks[i]))
		if err != nil || stock < 0 {
			return fmt.Errorf("SKU「%s」库存不正确", spec)
		}
		var skuID int64
		if i < len(ids) {
			skuID, _ = strconv.ParseInt(ids[i], 10, 64)
		}
		if skuID > 0 {
			err = catalog.UpdateSKU(h.DB, skuID, spec, price, stock)
		} else {
			_, err = catalog.CreateSKU(h.DB, productID, spec, price, stock)
		}
		if err != nil {
			return err
		}
	}
	return nil
}
```

HTML 表单里同名字段重复出现时，`r.Form["sku_spec"]` 拿到的是切片，四个切片按下标对齐成一行 SKU。空规格行跳过（表单预置了 3 行空白供新增）。带 `sku_id` 的行走更新、不带的走新建，一次提交完成增改。错误信息带上规格名，管理员能立刻定位哪行填错了。

价格输入是「元」，存储是「分」，转换不用浮点：

```go [internal/admin/admin.go]
// parseYuanToCents parses "12", "12.3", "12.34" into cents without floats.
func parseYuanToCents(s string) (int64, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, errors.New("金额不能为空")
	}
	neg := false
	if strings.HasPrefix(s, "-") {
		neg = true
		s = s[1:]
	}
	parts := strings.Split(s, ".")
	if len(parts) > 2 {
		return 0, errors.New("金额格式不正确")
	}
	yuan, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return 0, errors.New("金额格式不正确")
	}
	var cents int64
	if len(parts) == 2 {
		frac := parts[1]
		if len(frac) > 2 {
			return 0, errors.New("金额最多两位小数")
		}
		for len(frac) < 2 {
			frac += "0"
		}
		cents, err = strconv.ParseInt(frac, 10, 64)
		if err != nil {
			return 0, errors.New("金额格式不正确")
		}
	}
	total := yuan*100 + cents
	if neg {
		total = -total
	}
	return total, nil
}
```

为什么不用 `strconv.ParseFloat` 再乘 100？`0.1` 这类十进制小数在二进制浮点里是近似值，`19.99 * 100` 可能得到 `1998.9999...`，截断成整数就少了 1 分。字符串拆分后整数部分乘 100、小数部分补齐两位再相加，全程整数运算，精确无误。小数超过两位直接拒绝（金额最小单位是分，不做四舍五入猜测）。

商品上下架是两个独立的 POST 接口，共用一个内部方法：

```go [internal/admin/admin.go]
func (h *Handler) PublishProduct(w http.ResponseWriter, r *http.Request) {
	h.setProductStatus(w, r, "published", "商品已上架")
}

func (h *Handler) UnpublishProduct(w http.ResponseWriter, r *http.Request) {
	h.setProductStatus(w, r, "draft", "商品已下架")
}
```

下架立刻生效：前台列表查不到、详情页 404、购物车里已有的该商品在结算时被拦下（第 5 章的定价检查）。已下单的订单不受影响——订单存的是快照。

## 优惠券创建：日期到时间戳的细节

```go [internal/admin/admin.go]
	expires, err4 := time.ParseInLocation("2006-01-02", r.FormValue("expires_date"), time.Local)
	if err1 != nil || err2 != nil || err3 != nil || err4 != nil {
		redirectErr(w, r, "/admin/coupons", "优惠券参数不正确")
		return
	}
	// Expire at end of the chosen day.
	expiresAt := expires.Add(24*time.Hour - time.Second).Unix()
```

表单里选的是日期（`2027-12-31`），语义是「这一天之内可用」。解析成当天 00:00 再加 24 小时减 1 秒，得到当天 23:59:59 的过期时间戳。校验逻辑是 `ExpiresAt <= now` 即过期（第 4 章），所以过期点设在日末，用户在到期日整天都能用。`ParseInLocation` 用本地时区解析——日期语义跟商家所在时区走，部署时通过 `TZ` 环境变量设定（第 10 章）。

## 审计日志：谁改了什么

后台每个写操作成功后写一条审计日志：

```go [internal/admin/admin.go]
func audit(db *sql.DB, adminID int64, action, target, detail string) {
	if _, err := db.Exec(`INSERT INTO audit_logs(admin_id,action,target,detail,created_at) VALUES(?,?,?,?,?)`,
		adminID, action, target, detail, time.Now().Unix()); err != nil {
		slog.Error("audit log", "err", err)
	}
}
```

调用点遍布后台写操作：`product.save`（detail 是商品标题）、`product.published`/`product.draft`、`order.ship`（detail 是物流单号）、`order.refund_approve`（detail 是退款原因）、`review.approved`/`review.rejected`、`coupon.create`（detail 是优惠码）。出问题时查 `audit_logs` 就能还原操作序列：哪个管理员、什么时间、对哪个对象、做了什么。

审计写入失败只打日志、不回滚业务操作——审计是旁路记录，不能因为审计表写不进去就让发货失败。反过来，业务操作失败时不会写审计（调用点都在业务成功之后）。这是审计日志的常见取舍：强一致审计（同事务）更严格，但会让审计故障拖垮业务；本实现选择业务优先、审计尽力而为，失败时 slog 里留痕。

一个细节：`audit` 在业务事务提交**之后**调用（比如发货是 `tx.Commit()` 后再 audit）。如果进程在提交和写审计之间崩溃，这条审计会丢。对单商家商城可接受；金融级系统会把审计写进同一事务或用 outbox 模式。

## 用户与订单管理页

用户列表页复用仪表盘模板展示全部用户（用户名、角色、注册时间）。订单管理页支持按状态筛选，并为每个订单加载明细：

```go [internal/admin/admin.go]
func (h *Handler) OrdersPage(w http.ResponseWriter, r *http.Request) {
	orders, err := order.ListAll(h.DB, r.URL.Query().Get("status"))
	if err != nil {
		http.Error(w, "server error", http.StatusInternalServerError)
		return
	}
	for i := range orders {
		if full, err := order.GetByID(h.DB, orders[i].ID); err == nil {
			orders[i].Items = full.Items
		}
	}
	h.Render(w, r, "admin/orders.html", map[string]any{
		"Title": "订单管理", "Orders": orders, "Status": r.URL.Query().Get("status"),
	})
}
```

`ListAll` 联表查出订单和下单用户名，再逐单补明细（后台页订单量有限，N+1 可接受）。按 `?status=paid` 筛选就能得到待发货列表，`?status=refunding` 是待审退款列表——状态机状态直接就是后台的工作队列。

## 运行验证

```bash
B=http://127.0.0.1:8080
csrf() { grep -o 'name="csrf_token" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//'; }

# 普通用户访问后台 -> 403
curl -s -b buyer.jar -o /dev/null -w "buyer /admin: %{http_code}\n" $B/admin
# 预期：403

# 未登录访问后台 -> 跳登录页
curl -s -o /dev/null -w "guest /admin: %{http_code} -> %{redirect_url}\n" $B/admin
# 预期：303 -> /login

# 仪表盘指标（完成前几章的下单支付后）
curl -s -b admin.jar $B/admin | grep -oE "今日订单|待发货|待审核" | sort | uniq -c
# 预期：三个指标标签都出现

# 按状态筛选订单
curl -s -b admin.jar "$B/admin/orders?status=paid" | grep -c "已支付"
# 预期：>=1（有待发货订单时）

# 下架商品后前台不可见
curl -s -b admin.jar $B/admin/products -o p.html
T=$(csrf < p.html)
curl -s -b admin.jar -o /dev/null -d "csrf_token=$T" $B/admin/products/1/unpublish
curl -s -o /dev/null -w "detail after unpublish: %{http_code}\n" $B/products/1
# 预期：404
curl -s -b admin.jar $B/admin/products -o p.html
T=$(csrf < p.html)
curl -s -b admin.jar -o /dev/null -d "csrf_token=$T" $B/admin/products/1/publish

# 审计日志
python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
for row in db.execute('SELECT admin_id, action, target, detail FROM audit_logs ORDER BY id'):
    print(row)
"
# 预期：product.save、coupon.create、order.ship、review.approved、
# order.refund_approve、product.draft、product.published 等记录齐全
```

金额解析的边界可以这样验：后台把某 SKU 价格改成 `19.99` 保存，再查数据库：

```bash
python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT price_cents FROM skus').fetchall())
"
# 预期：1999（精确到分，没有浮点误差）
```

## 用到的示例知识点

- [HTTP 服务端](/http-servers)：后台路由与中间件组装
- [结构体](/structs)：`Metrics` 指标聚合结构体
- [切片](/slices)：表单多值字段 `r.Form["sku_spec"]` 的处理
- [字符串格式化](/string-formatting)：审计 target 的拼装、金额解析的字符串拆分
- [时间](/time)：今日零点计算、日期解析与日末过期
- [日志](/logging)：审计失败时的 slog 记录
- [错误处理](/errors)：参数校验失败的统一重定向提示
- [排序](/sorting)：列表按时间倒序的查询约定

## 小结

- 后台路由统一套管理员中间件，权限在入口层解决，handler 不重复写
- 仪表盘四个指标四条聚合查询，成交额按支付时间统计
- 商品表单一提交存商品加多行 SKU，金额字符串解析成整数分、不用浮点
- 优惠券到期日按本地时区日末计算
- 每个后台写操作记审计日志（操作者/动作/目标/细节），审计失败不拖垮业务
