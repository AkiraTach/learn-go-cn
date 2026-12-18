---
title: 下单与订单状态机：事务、超时取消
description: 下单是一个事务：重新定价、核销优惠券、原子扣库存、写订单与快照、清空购物车，任何一步失败整体回滚；订单状态流转集中在一个状态机里，待支付订单 30 分钟超时自动取消。
---

# 下单与订单状态机：事务、超时取消

下单是商城最核心的一次写入：它同时动购物车、优惠券、库存、订单四张表。这一章把结账做成一个事务，并给订单建立严格的状态机，再加上超时自动取消的后台协程。

## 本章目标

- 结账事务的六步：读购物车 → 重新定价 → 核销优惠券 → 扣库存 → 写订单与快照 → 清购物车
- 订单号生成：时间戳 + 随机后缀，唯一约束兜底
- 订单状态机：合法流转表 + 条件 UPDATE，非法流转一律拒绝
- 地址与商品信息快照：订单记录成交时刻的事实
- 超时取消：后台协程每分钟扫描，取消过期订单并释放库存与优惠券

## 结账事务：全有或全无

结账的核心函数 `Checkout` 把所有步骤包在一个事务里。先看开头——开启事务、读购物车、按当前价格重新定价：

```go [internal/order/checkout.go]
// Checkout creates an order in one transaction: reprice from the cart,
// consume the coupon, atomically deduct stock, write order + snapshots,
// clear the cart. Any failure rolls everything back.
func Checkout(db *sql.DB, userID int64, addressSnapshot, couponCode string) (string, error) {
	tx, err := db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	items, err := cart.ListTx(tx, userID)
	if err != nil {
		return "", err
	}
	if len(items) == 0 {
		return "", ErrEmptyCart
	}

	var lines []checkoutLine
	var goodsCents int64
	for _, it := range items {
		d, err := catalog.GetSKUDetailTx(tx, it.SKUID)
		if err != nil {
			return "", errors.New("购物车中有商品已不存在")
		}
		if d.ProductStatus != "published" {
			return "", fmt.Errorf("商品「%s」已下架", d.ProductTitle)
		}
		lines = append(lines, checkoutLine{detail: d, qty: it.Qty})
		goodsCents += d.PriceCents * int64(it.Qty)
	}
```

- `defer tx.Rollback()` 是事务的惯用法：任何提前 return 都会回滚；成功路径最后 `Commit()`，Commit 之后的 Rollback 返回错误但无副作用（`database/sql` 保证）。
- 价格在事务内重新读取（`GetSKUDetailTx`），不信任购物车页展示的价格——用户在购物车页停留期间商品可能改价或下架，结账以事务内读到的为准。下架商品直接让整单失败并报出商品名，让用户回购物车处理。
- 所有跨域调用都走事务版函数（`ListTx`、`GetSKUDetailTx`），保证它们看到的是同一事务快照。

中间两步：核销优惠券、扣库存。

```go [internal/order/checkout.go]
	var couponID sql.NullInt64
	var discountCents int64
	if strings.TrimSpace(couponCode) != "" {
		id, discount, err := promotion.UseTx(tx, couponCode, goodsCents)
		if err != nil {
			return "", err
		}
		couponID = sql.NullInt64{Int64: id, Valid: true}
		discountCents = discount
	}

	for _, l := range lines {
		if err := inventory.DecrementTx(tx, l.detail.ID, l.qty); err != nil {
			if errors.Is(err, inventory.ErrInsufficientStock) {
				return "", fmt.Errorf("商品「%s %s」库存不足", l.detail.ProductTitle, l.detail.Spec)
			}
			return "", err
		}
	}
```

库存不足的错误被翻译成带商品名的提示（「商品「无线耳机 Pro 黑色」库存不足」），用户能立刻知道是哪件。任何一步失败都 return，defer 的 Rollback 把优惠券核销、已扣的库存全部撤销——不会出现「券用了但订单没成」或「库存扣了但没订单」的中间状态。

最后写订单、写明细快照、清购物车、提交：

```go [internal/order/checkout.go]
	shippingCents, payCents := CalculateTotals(goodsCents, discountCents)
	now := time.Now()
	orderNo := newOrderNo()
	res, err := tx.Exec(`INSERT INTO orders(order_no,user_id,status,total_cents,discount_cents,shipping_cents,pay_cents,address_snapshot,coupon_id,expires_at,created_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
		orderNo, userID, StatusPendingPayment, goodsCents, discountCents, shippingCents, payCents,
		addressSnapshot, couponID, now.Add(PaymentTimeout).Unix(), now.Unix())
	if err != nil {
		return "", err
	}
	orderID, err := res.LastInsertId()
	if err != nil {
		return "", err
	}
	for _, l := range lines {
		if _, err := tx.Exec(`INSERT INTO order_items(order_id,sku_id,product_title_snapshot,spec_snapshot,price_cents,qty) VALUES(?,?,?,?,?,?)`,
			orderID, l.detail.ID, l.detail.ProductTitle, l.detail.Spec, l.detail.PriceCents, l.qty); err != nil {
			return "", err
		}
	}
	if err := cart.ClearTx(tx, userID); err != nil {
		return "", err
	}
	if err := tx.Commit(); err != nil {
		return "", err
	}
	return orderNo, nil
```

订单初始状态是 `pending_payment`（待支付），`expires_at` 是 30 分钟后——库存已经扣了，但钱还没付，超时未付就要把库存还回去（本章后半部分）。订单明细存的是快照：商品标题、规格、单价都抄一份进 `order_items`，以后商品改名、改价、甚至删除，历史订单显示的仍是成交时的样子。地址同理，下单时把收货地址拼成文本快照存入 `address_snapshot`，用户之后改地址簿不影响已下订单。

订单号由时间戳加随机后缀组成：

```go [internal/order/checkout.go]
func newOrderNo() string {
	b := make([]byte, 4)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return fmt.Sprintf("%s%s", time.Now().Format("20060102150405"), strings.ToUpper(hex.EncodeToString(b)))
}
```

`20261218073342BBF7C90A` 这种格式：14 位时间戳便于按时间排序和人工核对，8 位十六进制随机后缀防猜测（订单号会出现在 URL 里，不能用自增 ID 让别人遍历）。`orders.order_no` 有 UNIQUE 约束，万一随机碰撞，插入失败、整单回滚，用户重试即可——概率极低，约束兜底。

## 订单状态机：流转只能走表里写的路

订单有七个状态：`pending_payment`（待支付）、`paid`（已支付）、`shipped`（已发货）、`completed`（已完成）、`cancelled`（已取消）、`refunding`（退款中）、`refunded`（已退款）。合法流转写成一张表：

```go [internal/order/order.go]
var transitions = map[string][]string{
	StatusPendingPayment: {StatusPaid, StatusCancelled},
	StatusPaid:           {StatusShipped, StatusRefunding},
	StatusShipped:        {StatusCompleted, StatusRefunding},
	StatusRefunding:      {StatusRefunded},
	StatusCompleted:      {},
	StatusCancelled:      {},
	StatusRefunded:       {},
}

func CanTransition(from, to string) bool {
	for _, allowed := range transitions[from] {
		if allowed == to {
			return true
		}
	}
	return false
}
```

读表的方式：待支付只能去已支付或已取消；已支付可以发货或申请退款；已发货可以确认收货（完成）或申请退款；退款中只能去已退款；完成、取消、已退款是终态，无路可走。所有状态变更都必须经过唯一的入口 `TransitionTx`：

```go [internal/order/order.go]
// TransitionTx is the single place order status changes. The conditional
// UPDATE makes concurrent transitions safe: only one caller wins.
func TransitionTx(tx *sql.Tx, orderID int64, from, to string) error {
	if !CanTransition(from, to) {
		return ErrInvalidTransition
	}
	now := time.Now().Unix()
	var res sql.Result
	var err error
	switch to {
	case StatusPaid:
		res, err = tx.Exec(`UPDATE orders SET status=?,paid_at=? WHERE id=? AND status=?`, to, now, orderID, from)
	case StatusShipped:
		res, err = tx.Exec(`UPDATE orders SET status=?,shipped_at=? WHERE id=? AND status=?`, to, now, orderID, from)
	case StatusCompleted:
		res, err = tx.Exec(`UPDATE orders SET status=?,completed_at=? WHERE id=? AND status=?`, to, now, orderID, from)
	default:
		res, err = tx.Exec(`UPDATE orders SET status=? WHERE id=? AND status=?`, to, orderID, from)
	}
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrInvalidTransition
	}
	return nil
}
```

两道防线：

1. **流转表校验**：`CanTransition(from, to)` 不通过直接拒绝。「已取消的订单又收到支付回调」「已完成的订单重复申请退款」这类非法操作在入口就被挡住。
2. **条件 UPDATE**：`WHERE id=? AND status=?` 要求订单当前状态确实是 `from`。并发场景下两个操作同时想流转同一订单（比如用户点取消的同时支付回调到达），只有一个能更新成功（影响行数 1），另一个影响行数 0、被拒绝。支付回调和取消订单的竞态在第 6 章还会遇到，靠的就是这道防线。

流转到已支付/已发货/已完成时顺带写上对应时间戳（`paid_at` 等），后台的「今日成交额」统计就靠 `paid_at`。

取消订单要连带释放库存和优惠券，同样在事务里完成：

```go [internal/order/order.go]
// CancelTx cancels a pending-payment order and releases stock and coupon.
func CancelTx(tx *sql.Tx, o *Order) error {
	if err := TransitionTx(tx, o.ID, StatusPendingPayment, StatusCancelled); err != nil {
		return err
	}
	return restoreStockAndCouponTx(tx, o)
}
```

先流转状态（抢到「取消权」），再恢复库存和优惠券。如果订单刚被支付回调抢先变成了已支付，`TransitionTx` 失败，取消整体回滚，库存不会被错误释放。

订单的归属校验在每个用户侧操作里都做：

```go [internal/order/order.go]
func Cancel(db *sql.DB, orderNo string, userID int64) error {
	o, err := GetByNo(db, orderNo)
	if err != nil {
		return err
	}
	if o.UserID != userID {
		return errors.New("订单不存在")
	}
```

订单号属于别人时返回「订单不存在」而不是「无权访问」——不泄露订单是否存在。订单详情页同理，非本人订单直接 404。

## 超时取消：后台协程扫过期订单

待支付订单占着库存，30 分钟不付款就应释放。`main` 里启动了一个协程每分钟扫描：

```go [internal/order/order.go]
func StartTimeoutLoop(ctx context.Context, db *sql.DB) {
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				n, err := CancelExpired(db)
				if err != nil {
					slog.Error("cancel expired orders", "err", err)
				} else if n > 0 {
					slog.Info("cancelled expired orders", "count", n)
				}
			}
		}
	}()
}
```

`select` 同时等 context 取消和 ticker 触发：进程收到终止信号时协程干净退出（第 1 章的优雅关闭）。扫描函数逐个取消过期订单：

```go [internal/order/order.go]
// CancelExpired cancels every pending-payment order past its deadline.
func CancelExpired(db *sql.DB) (int, error) {
	rows, err := db.Query(`SELECT id FROM orders WHERE status='pending_payment' AND expires_at <= ?`, time.Now().Unix())
	if err != nil {
		return 0, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	cancelled := 0
	for _, id := range ids {
		o, err := GetByID(db, id)
		if err != nil {
			continue
		}
		tx, err := db.Begin()
		if err != nil {
			return cancelled, err
		}
		if err := CancelTx(tx, o); err != nil {
			tx.Rollback()
			continue
		}
		if err := tx.Commit(); err != nil {
			return cancelled, err
		}
		cancelled++
	}
	return cancelled, nil
}
```

每个订单一个独立事务：某个订单取消失败（比如恰好在这一刻被支付了，`CancelTx` 里的状态流转失败）只跳过它，不影响其他订单。查询走 `idx_orders_status_exp` 索引（`status, expires_at` 复合索引），订单量再大扫描也快。用户点「去支付」时还会即时检查一次过期（`Initiate` 里先 `CancelExpired` 再提示），不等下一分钟的扫描。

## 运行验证

完整走一遍下单（买家购物车已有 2 件「无线耳机 Pro」，优惠券 `WELCOME20`）：

```bash
B=http://127.0.0.1:8080
csrf() { grep -o 'name="csrf_token" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//'; }

curl -s -b buyer.jar $B/checkout -o c.html
T=$(csrf < c.html)
LOC=$(curl -s -b buyer.jar -o /dev/null -w "%{redirect_url}" \
  -d "csrf_token=$T&receiver=张三&phone=13800000000&detail=测试地址1号&coupon_code=WELCOME20" $B/orders)
echo "$LOC"
ON=$(echo "$LOC" | sed 's|.*/orders/||; s|?.*||')
# 预期：/orders/20261218XXXXXXXX?notice=下单成功，请在30分钟内支付

python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT order_no,status,total_cents,discount_cents,shipping_cents,pay_cents FROM orders').fetchall())
print('stock:', db.execute('SELECT stock FROM skus').fetchall())
print('coupon used:', db.execute('SELECT used_stock FROM coupons').fetchall())
print('cart rows:', db.execute('SELECT COUNT(*) FROM carts').fetchone())
"
# 预期：status=pending_payment，金额 25800/2000/0/23800；
# 库存从 10 变 8；优惠券 used_stock=1；购物车已清空
```

验证超时取消：再下一笔单独的订单专门做超时验证（上一笔待支付订单留给下一章支付），把它的过期时间改到过去，等一分钟看扫描结果：

```bash
curl -s -b buyer.jar $B/products/1 -o detail.html
T=$(csrf < detail.html)
curl -s -b buyer.jar -o /dev/null -d "csrf_token=$T&sku_id=1&qty=1" $B/cart/add
curl -s -b buyer.jar $B/checkout -o c.html
T=$(csrf < c.html)
LOC2=$(curl -s -b buyer.jar -o /dev/null -w "%{redirect_url}" \
-d "csrf_token=$T&receiver=张三&phone=13800000000&detail=测试地址1号" $B/orders)
ON2=$(echo "$LOC2" | sed 's|.*/orders/||; s|?.*||')
python3 -c "
import sqlite3, time
db = sqlite3.connect('shop.db')
db.execute('UPDATE orders SET expires_at=? WHERE order_no=?', (int(time.time()) - 60, '$ON2'))
db.commit()
"
sleep 65
python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT order_no, status FROM orders ORDER BY id').fetchall())
print('stock:', db.execute('SELECT stock FROM skus').fetchall())
print('coupon used:', db.execute('SELECT used_stock FROM coupons').fetchall())
"
# 预期：第二笔订单 status=cancelled，第一笔仍 pending_payment；
# 库存回到 8（第一笔占 2 件），优惠券 used_stock 仍为 1；
# 服务日志出现 msg="cancelled expired orders" count=1
```

状态机与超时逻辑也有单元测试覆盖：

```bash
go test ./internal/order/ -v
# 预期：TestConcurrentCheckoutNoOversell、TestCalculateTotals、
# TestCheckoutWithCouponAndStock、TestTimeoutCancelReleasesStockAndCoupon、
# TestStateMachineRejectsIllegalTransitions、TestTransitionTxRejectsCancelledOrderPayment 全部 PASS
```

## 用到的示例知识点

- [协程](/goroutines)：超时扫描协程的启动与退出
- [定时器](/timers)：`time.NewTicker` 周期性触发
- [上下文](/context)：用 context 控制协程生命周期
- [Map](/maps)：状态流转表 `map[string][]string`
- [错误处理](/errors)：哨兵错误与 `errors.Is` 判断库存不足
- [时间](/time)：支付截止时间的计算与比较
- [随机数](/random-numbers)：订单号的随机后缀
- [字符串格式化](/string-formatting)：`fmt.Sprintf` 拼订单号、错误信息
- [测试与基准测试](/testing-and-benchmarking)：状态机合法/非法流转的表驱动测试
- [超时处理](/timeouts)：与本章订单超时相对照的 select 超时模式

## 小结

- 结账六步全在一个事务里：定价、核销券、扣库存、写订单快照、清购物车，失败全回滚
- 价格在事务内重新读取，订单存商品与地址快照，历史订单不受后续改价改名影响
- 状态流转只有 `TransitionTx` 一个入口：流转表校验 + 条件 UPDATE 双重防线
- 非本人订单一律当不存在处理，不泄露订单存在性
- 后台协程每分钟取消过期订单并释放库存与优惠券，每个订单独立事务
