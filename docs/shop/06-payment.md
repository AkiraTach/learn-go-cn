---
title: 支付回调：HMAC 验签、幂等
description: 支付渠道抽象成一个接口，回调先用 HMAC-SHA256 验签再入账；幂等靠唯一约束加条件更新，同一回调重复到达只入账一次。
---

# 支付回调：HMAC 验签、幂等

支付是商城里最不能出错的环节：钱付了订单没变状态，用户骂；回调重复入账两次，账目乱。这一章实现一个 Mock 支付渠道，把真实渠道（支付宝、微信、Stripe）共同的骨架做完整：发起支付、异步回调、签名验证、幂等入账。接真实渠道时只需再实现同一个接口。

## 本章目标

- 用 `Provider` 接口抽象支付渠道，Mock 是第一个实现
- 支付记录与订单分离：一个订单可以有支付尝试记录，回调按渠道流水号定位
- HMAC-SHA256 签名：签名字段拼接、密钥来源、常量时间比较
- 回调入账五道校验：验签 → 状态 → 定位支付 → 金额核对 → 条件更新入账
- 幂等：重复回调返回成功但不重复入账

## 渠道抽象：一个接口两个方法

```go [internal/payment/payment.go]
// Provider is the payment channel abstraction. Mock is the only
// implementation now; a real channel implements the same two methods.
type Provider interface {
	Name() string
	Sign(tradeNo, orderNo string, amountCents int64, status string) string
	Verify(tradeNo, orderNo string, amountCents int64, status, sign string) bool
}

type MockProvider struct{}

func (MockProvider) Name() string { return "mock" }

func secret() string {
	if s := os.Getenv("PAYMENT_SECRET"); s != "" {
		return s
	}
	return "dev-mock-secret"
}

func (MockProvider) Sign(tradeNo, orderNo string, amountCents int64, status string) string {
	mac := hmac.New(sha256.New, []byte(secret()))
	fmt.Fprintf(mac, "%s|%s|%d|%s", tradeNo, orderNo, amountCents, status)
	return hex.EncodeToString(mac.Sum(nil))
}

func (m MockProvider) Verify(tradeNo, orderNo string, amountCents int64, status, sign string) bool {
	expected := m.Sign(tradeNo, orderNo, amountCents, status)
	return hmac.Equal([]byte(expected), []byte(sign))
}
```

签名是对 `trade_no|order_no|amount_cents|status` 这串字段做 HMAC-SHA256。HMAC 是带密钥的哈希：只有持有密钥的一方能算出正确签名。回调参数里任何一个字段被篡改（比如把金额改小），签名就对不上。真实渠道的签名算法各不相同（有的用 RSA、有的字段排序规则不同），但「对关键字段签名、回调时重算比对」这个骨架是通用的，所以接口只暴露 `Sign`/`Verify` 两个方法。

比对签名用 `hmac.Equal`，它内部是常量时间比较，防止攻击者通过响应耗时逐字节试出正确签名。密钥从环境变量 `PAYMENT_SECRET` 读取，默认值 `dev-mock-secret` 只供本地开发——生产环境必须改掉，否则任何人都能伪造回调（第 9 章还会强调）。

## 发起支付：先建支付记录

用户点「去支付」时，服务端先在 `payments` 表建一条待支付记录，拿到渠道流水号，再把用户送到确认页：

```go [internal/payment/payment.go]
// CreateOrGetPending returns a pending payment for the order, reusing an
// existing pending one so repeated pay clicks do not pile up payments.
func CreateOrGetPending(db *sql.DB, o *order.Order) (*Payment, error) {
	var p Payment
	var tradeNo sql.NullString
	err := db.QueryRow(`SELECT id,order_id,provider,provider_trade_no,amount_cents,status,created_at
		FROM payments WHERE order_id=? AND status='pending' ORDER BY id DESC LIMIT 1`, o.ID).
		Scan(&p.ID, &p.OrderID, &p.Provider, &tradeNo, &p.AmountCents, &p.Status, &p.CreatedAt)
	if err == nil && p.AmountCents == o.PayCents {
		p.ProviderTradeNo = tradeNo.String
		return &p, nil
	}
	p = Payment{OrderID: o.ID, Provider: DefaultProvider.Name(), ProviderTradeNo: newTradeNo(), AmountCents: o.PayCents, Status: "pending", CreatedAt: time.Now().Unix()}
	res, err := db.Exec(`INSERT INTO payments(order_id,provider,provider_trade_no,amount_cents,status,created_at) VALUES(?,?,?,?,?,?)`,
		p.OrderID, p.Provider, p.ProviderTradeNo, p.AmountCents, p.Status, p.CreatedAt)
	if err != nil {
		return nil, err
	}
	p.ID, _ = res.LastInsertId()
	return &p, nil
}
```

- 已有金额相同的 pending 记录就复用：用户反复点支付、刷新页面，不会堆出一堆支付记录。
- `provider_trade_no` 是我们生成的渠道流水号（`MOCK` + 时间戳 + 随机后缀），在 `payments` 表上有 UNIQUE 约束。回调时靠它定位支付记录——这是幂等的锚点。
- 支付金额取订单的 `pay_cents`（应付金额），在建记录时定格。回调时还要再和订单金额核对一次（见下文）。

发起支付的 handler 先做状态检查：

```go [internal/payment/payment.go]
	if o.Status != order.StatusPendingPayment {
		redirectErr(w, r, "/orders/"+orderNo, "订单当前状态不能支付")
		return
	}
	if o.ExpiresAt <= time.Now().Unix() {
		_, _ = order.CancelExpired(h.DB)
		redirectErr(w, r, "/orders/"+orderNo, "订单已超时取消")
		return
	}
```

订单已过期就先触发一次超时取消再提示，不等后台协程的下一分钟扫描。订单归属校验（`o.UserID != u.ID` 返回 404）和第 5 章一致。

## 回调入账：五道校验

回调处理是本章核心。支付渠道的服务器在用户付完款后，向 `POST /payment/callback` 发表单：`provider_trade_no`、`order_no`、`amount_cents`、`status`、`sign`。入账逻辑 `ProcessCallback` 依次做五道校验：

```go [internal/payment/callback.go]
// ProcessCallback settles a payment exactly once. Idempotency comes from
// the payments.provider_trade_no unique constraint plus conditional status
// updates, never from read-then-write. Returns processed=true only for the
// call that actually moved the order to paid.
func ProcessCallback(db *sql.DB, params CallbackParams) (bool, error) {
	if !DefaultProvider.Verify(params.TradeNo, params.OrderNo, params.AmountCents, params.Status, params.Sign) {
		slog.Warn("payment callback bad signature", "trade_no", params.TradeNo, "order_no", params.OrderNo)
		return false, ErrBadSignature
	}
	if params.Status != "success" {
		return false, errors.New("支付未成功")
	}
	tx, err := db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()

	var paymentID, orderID, amount int64
	var payStatus string
	err = tx.QueryRow(`SELECT id,order_id,amount_cents,status FROM payments WHERE provider_trade_no=?`, params.TradeNo).
		Scan(&paymentID, &orderID, &amount, &payStatus)
	if err != nil {
		return false, ErrPaymentNotFound
	}
	var orderNo string
	var payCents int64
	var orderStatus string
	err = tx.QueryRow(`SELECT order_no,pay_cents,status FROM orders WHERE id=?`, orderID).
		Scan(&orderNo, &payCents, &orderStatus)
	if err != nil {
		return false, err
	}
	if orderNo != params.OrderNo || amount != params.AmountCents || payCents != params.AmountCents {
		slog.Warn("payment callback amount mismatch", "trade_no", params.TradeNo,
			"callback_amount", params.AmountCents, "order_pay_cents", payCents)
		return false, ErrAmountMismatch
	}
```

1. **验签**：签名不对直接拒绝，并打警告日志（伪造回调的典型特征）。验签在开事务之前做，垃圾请求不占用数据库事务。
2. **状态**：只有 `status=success` 才入账，其他状态（失败、处理中）直接返回。
3. **定位支付**：按 `provider_trade_no` 查支付记录。查不到返回 `ErrPaymentNotFound`（handler 映射成 404）。
4. **金额核对**：回调金额必须同时等于支付记录金额和订单应付金额，订单号也必须对得上。签名只能证明「参数是渠道发的」，金额核对防的是渠道侧或中间环节的金额错乱——两边都对上才入账。

第五道是入账本身，幂等在这里实现：

```go [internal/payment/callback.go]
	if payStatus == "paid" {
		// Duplicate callback: already settled, report success without changes.
		return false, tx.Commit()
	}
	res, err := tx.Exec(`UPDATE payments SET status='paid' WHERE id=? AND status='pending'`, paymentID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return false, tx.Commit()
	}
	if err := order.MarkPaidTx(tx, orderID); err != nil {
		if errors.Is(err, order.ErrInvalidTransition) {
			slog.Warn("payment callback for non-payable order", "order_no", orderNo, "status", orderStatus)
			return false, ErrOrderNotPayable
		}
		return false, err
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	slog.Info("payment settled", "order_no", orderNo, "trade_no", params.TradeNo, "amount_cents", params.AmountCents)
	return true, nil
```

幂等的三层保障：

- **已入账直接返回成功**：支付记录已经是 `paid`，说明这是重复回调，提交空事务、返回成功。渠道收到成功响应就不会再重试；就算它重试，也只是再走一遍这个分支。
- **条件 UPDATE 抢入账权**：`UPDATE payments SET status='paid' WHERE id=? AND status='pending'`。两个相同的回调并发到达，只有一个能把状态从 pending 推到 paid（影响行数 1），另一个影响行数 0、直接返回。入账权由数据库原子性裁决，不靠「先查状态再改」。
- **订单状态机兜底**：`MarkPaidTx` 走第 5 章的 `TransitionTx`，要求订单当前是 `pending_payment`。如果订单刚被超时取消（状态已变 cancelled），流转失败，返回 `ErrOrderNotPayable` 并回滚——支付记录也不会被标成已付。这种「钱付了但订单已取消」的极端情况需要人工对账退款，日志里留了 order_no 和状态供排查。

返回值 `processed` 只在真正把订单推到已支付的那一次为 true，重复回调为 false。测试就断言这个语义。

回调的 HTTP 入口很薄：

```go [internal/payment/callback.go]
// Callback handles POST /payment/callback. No CSRF here; the HMAC
// signature is the authentication.
func (h *Handler) Callback(w http.ResponseWriter, r *http.Request) {
	amount, _ := strconv.ParseInt(r.FormValue("amount_cents"), 10, 64)
	params := CallbackParams{
		TradeNo:     r.FormValue("provider_trade_no"),
		OrderNo:     r.FormValue("order_no"),
		AmountCents: amount,
		Status:      r.FormValue("status"),
		Sign:        r.FormValue("sign"),
	}
	_, err := ProcessCallback(h.DB, params)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrPaymentNotFound) {
			status = http.StatusNotFound
		}
		http.Error(w, err.Error(), status)
		return
	}
	if r.FormValue("browser") == "1" {
		http.Redirect(w, r, "/orders/"+params.OrderNo+"?notice=支付成功", http.StatusSeeOther)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = w.Write([]byte("success"))
}
```

成功时回纯文本 `success`——这是渠道期望的确认信号（真实渠道各有约定，有的要回 `SUCCESS`、有的要回 XML）。验签失败、金额不一致回 400，支付记录不存在回 404，渠道收到非成功响应会按自己的策略重试或告警。

Mock 渠道的「确认支付」按钮在服务端构造一个签名正确的回调，走完全相同的 `ProcessCallback`：

```go [internal/payment/callback.go]
// MockConfirm is the mock channel's confirm button: it builds a correctly
// signed callback server-side and runs it through ProcessCallback, so the
// signature check is exercised exactly as with a real channel.
func (h *Handler) MockConfirm(w http.ResponseWriter, r *http.Request) {
	tradeNo := r.FormValue("provider_trade_no")
	var orderNo string
	var amount int64
	err := h.DB.QueryRow(`SELECT o.order_no,p.amount_cents FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.provider_trade_no=?`, tradeNo).
		Scan(&orderNo, &amount)
	if err != nil {
		http.Error(w, "payment not found", http.StatusNotFound)
		return
	}
	params := CallbackParams{
		TradeNo:     tradeNo,
		OrderNo:     orderNo,
		AmountCents: amount,
		Status:      "success",
	}
	params.Sign = DefaultProvider.Sign(params.TradeNo, params.OrderNo, params.AmountCents, params.Status)
	if _, err := ProcessCallback(h.DB, params); err != nil {
		redirectErr(w, r, "/orders/"+orderNo, err.Error())
		return
	}
	_ = time.Now
	http.Redirect(w, r, "/orders/"+orderNo+"?notice=支付成功", http.StatusSeeOther)
}
```

这样 Mock 不是「绕过验签的后门」，而是完整演练了真实渠道的路径：签名、验签、幂等、状态机，一步不少。换真实渠道时，渠道服务器直接打 `/payment/callback`，这段 Mock 代码删掉即可，入账逻辑一行不改。

## 运行验证

先跑幂等测试：

```bash
go test ./internal/payment/ -v
# 预期：TestCallbackIdempotent、TestCallbackRejectsBadSignatureAndAmountMismatch 全部 PASS
```

再手工演练外部回调。接续第 5 章：待支付订单 ON 还在（超时验证用的是另一笔订单）。点支付拿到流水号，然后用 Python 算签名发回调：

```bash
B=http://127.0.0.1:8080
csrf() { grep -o 'name="csrf_token" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//'; }

# 对待支付订单发起支付，拿到流水号（ON 为订单号）
curl -s -b buyer.jar "$B/orders/$ON" -o o.html
T=$(csrf < o.html)
LOC=$(curl -s -b buyer.jar -o /dev/null -w "%{redirect_url}" -d "csrf_token=$T" $B/orders/$ON/pay)
TN=$(echo "$LOC" | sed 's/.*pay=//')
AMT=$(python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT pay_cents FROM orders WHERE order_no=?', ('$ON',)).fetchone()[0])")
SIG=$(python3 -c "
import hmac, hashlib
msg = '$TN|$ON|$AMT|success'
print(hmac.new(b'test-secret', msg.encode(), hashlib.sha256).hexdigest())")

# 坏签名 -> 400
curl -s -o /dev/null -w "bad sig: %{http_code}\n" \
  -d "provider_trade_no=$TN&order_no=$ON&amount_cents=$AMT&status=success&sign=deadbeef" $B/payment/callback
# 预期：bad sig: 400

# 正确回调 -> success，订单变已支付
curl -s -w " [%{http_code}]\n" \
  -d "provider_trade_no=$TN&order_no=$ON&amount_cents=$AMT&status=success&sign=$SIG" $B/payment/callback
# 预期：success [200]

# 重复回调 -> 仍 success，但不重复入账
curl -s -w " [%{http_code}]\n" \
  -d "provider_trade_no=$TN&order_no=$ON&amount_cents=$AMT&status=success&sign=$SIG" $B/payment/callback
# 预期：success [200]

python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT status FROM orders WHERE order_no=?', ('$ON',)).fetchall())
print('paid payments:', db.execute(\"SELECT COUNT(*) FROM payments WHERE status='paid'\").fetchone())
"
# 预期：status=paid，paid payments 恰好 1 条
```

注意签名用的密钥是启动时的 `PAYMENT_SECRET=test-secret`，和服务器一致才能通过验签——这也顺带验证了密钥确实参与签名。

## 用到的示例知识点

- [SHA256 哈希](/sha256-hashes)：HMAC-SHA256 的底层哈希
- [接口](/interfaces)：`Provider` 渠道抽象与多实现
- [错误处理](/errors)：哨兵错误区分验签失败、金额不一致、记录不存在
- [日志](/logging)：回调异常与入账成功的结构化日志
- [时间](/time)：流水号时间戳与过期判断
- [随机数](/random-numbers)：渠道流水号的随机后缀
- [字符串格式化](/string-formatting)：签名串的拼装
- [测试与基准测试](/testing-and-benchmarking)：幂等与拒签的测试写法
- [HTTP 服务端](/http-servers)：回调入口的请求解析与响应

## 小结

- 渠道抽象成 `Sign`/`Verify` 接口，Mock 与真实渠道共用同一条入账路径
- 签名是 HMAC-SHA256（字段串 + 密钥），比较用 `hmac.Equal` 常量时间
- 入账五道校验：验签、状态、定位支付、金额核对、条件更新
- 幂等三层保障：已入账短路、条件 UPDATE 抢入账权、订单状态机兜底
- 重复回调返回 success 但不重复入账，渠道重试是安全的
