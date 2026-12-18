---
title: 发货、退款与评价审核
description: 管理员发货填物流单号，用户确认收货后订单完成；退款走「申请 → 审核 → 恢复库存」的两段式；评价只允许已完成订单发表，审核通过后才公开。
---

# 发货、退款与评价审核

订单支付成功后进入履约阶段：管理员发货、用户确认收货、订单完成。中间还可能发生退款。订单完成后用户可以评价商品，评价要过审核才公开。这一章把这三条链路走完。

## 本章目标

- 发货：管理员填物流单号，状态流转与单号写入同一事务
- 确认收货：用户操作，订单进入终态 completed
- 退款两段式：用户申请（refunding）→ 管理员审核（refunded），审核时恢复库存与优惠券
- 退款金额校验：不能超过实付金额，退款记录与支付记录联动
- 评价规则：只有已完成订单能评、只能评订单里的商品、一个订单对同一商品只能评一次
- 评价先审后显：pending 状态不公开，管理员通过后才出现在商品页

## 发货：状态流转与单号同事务

管理员发货时填物流单号，订单从 `paid` 流转到 `shipped`，单号和状态一起落库：

```go [internal/admin/admin.go]
func (h *Handler) ShipOrder(w http.ResponseWriter, r *http.Request) {
	u := user.CurrentUser(r)
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	tracking := strings.TrimSpace(r.FormValue("tracking_no"))
	if tracking == "" {
		redirectErr(w, r, "/admin/orders", "请填写物流单号")
		return
	}
	tx, err := h.DB.Begin()
	if err != nil {
		redirectErr(w, r, "/admin/orders", "发货失败")
		return
	}
	defer tx.Rollback()
	if err := order.TransitionTx(tx, id, order.StatusPaid, order.StatusShipped); err != nil {
		redirectErr(w, r, "/admin/orders", err.Error())
		return
	}
	if _, err := tx.Exec(`UPDATE orders SET tracking_no=? WHERE id=?`, tracking, id); err != nil {
		redirectErr(w, r, "/admin/orders", "发货失败")
		return
	}
	if err := tx.Commit(); err != nil {
		redirectErr(w, r, "/admin/orders", "发货失败")
		return
	}
	audit(h.DB, u.ID, "order.ship", fmt.Sprintf("order:%d", id), tracking)
	redirectNotice(w, r, "/admin/orders", "已发货")
}
```

`TransitionTx` 要求订单当前必须是 `paid`：待支付订单点发货会被状态机拒绝（流转表里没有 `pending_payment -> shipped`），已发货的订单重复点发货也会被拒（条件 UPDATE 影响行数为 0）。状态流转和物流单号在同一事务里提交，不会出现「状态已发货但单号没存上」的半成品。发货成功后写一条审计日志（`order.ship`，detail 是物流单号），第 8 章细讲审计。

## 确认收货：用户侧的终态操作

```go [internal/order/order.go]
func ConfirmReceipt(db *sql.DB, orderNo string, userID int64) error {
	o, err := GetByNo(db, orderNo)
	if err != nil {
		return err
	}
	if o.UserID != userID {
		return errors.New("订单不存在")
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := TransitionTx(tx, o.ID, StatusShipped, StatusCompleted); err != nil {
		return err
	}
	return tx.Commit()
}
```

只有 `shipped` 状态能确认收货，归属校验照例「非本人当不存在」。`completed` 是终态：流转表里它没有任何出边，完成后不能再申请退款——这是业务选择（确认收货即交易结束），状态机保证了它不会被绕过。

## 退款：申请与审核分开

退款分两段。第一段用户申请，订单进入 `refunding`：

```go [internal/order/order.go]
func RequestRefund(db *sql.DB, orderNo string, userID int64, reason string) error {
	o, err := GetByNo(db, orderNo)
	if err != nil {
		return err
	}
	if o.UserID != userID {
		return errors.New("订单不存在")
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := TransitionTx(tx, o.ID, o.Status, StatusRefunding); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE orders SET refund_reason=? WHERE id=?`, reason, o.ID); err != nil {
		return err
	}
	return tx.Commit()
}
```

流转表里 `paid -> refunding` 和 `shipped -> refunding` 都合法（发货前后都能申请），`pending_payment` 不行（没付钱的订单直接取消即可），`completed` 不行。退款原因和状态流转同事务写入。

第二段管理员审核通过，真正的钱货回滚发生在这里：

```go [internal/admin/admin.go]
	pay, err := payment.GetPaidPaymentTx(tx, id)
	if err != nil {
		redirectErr(w, r, "/admin/orders", "找不到已支付的支付记录")
		return
	}
	if o.PayCents > pay.AmountCents {
		redirectErr(w, r, "/admin/orders", "退款金额不能超过实付金额")
		return
	}
	if err := order.TransitionTx(tx, id, order.StatusRefunding, order.StatusRefunded); err != nil {
		redirectErr(w, r, "/admin/orders", err.Error())
		return
	}
	if err := payment.InsertRefundTx(tx, id, pay.ID, o.PayCents, o.RefundReason); err != nil {
		redirectErr(w, r, "/admin/orders", "退款失败")
		return
	}
	if err := order.RestoreForRefundTx(tx, o); err != nil {
		redirectErr(w, r, "/admin/orders", "退款失败")
		return
	}
	if err := tx.Commit(); err != nil {
		redirectErr(w, r, "/admin/orders", "退款失败")
		return
	}
	audit(h.DB, u.ID, "order.refund_approve", fmt.Sprintf("order:%d", id), o.RefundReason)
```

审核在一个事务里做四件事：

1. **找已支付的支付记录**：退款必须对应一笔真实付款，找不到就拒绝。
2. **金额校验**：退款金额（本实现是全额退 `pay_cents`）不能超过实付金额。即使是全额退也写这道校验——将来支持部分退款时它就是防线。
3. **状态流转** `refunding -> refunded`，抢到「退款权」。
4. **写退款记录 + 恢复库存与优惠券**：`InsertRefundTx` 往 `refunds` 表写一行并把支付记录标为 `refunded`；`RestoreForRefundTx` 把每个 SKU 的库存加回、优惠券次数释放（和取消订单共用同一段恢复逻辑）。

任何一步失败，整个事务回滚：不会出现「状态变已退款但库存没回来」或「退款记录写了但订单状态没变」。Mock 渠道没有真实的打款动作，退款记录就是账面凭证；接真实渠道时在 `InsertRefundTx` 前后调用渠道退款 API 即可，事务边界不变。

## 评价：三道规则

评价是商城里最容易被刷的部分，规则定得严：

```go [internal/review/review.go]
func Create(db *sql.DB, userID int64, orderNo string, productID int64, rating int, body string) error {
	if rating < 1 || rating > 5 {
		return errors.New("评分必须是1到5")
	}
	body = strings.TrimSpace(body)
	if body == "" {
		return errors.New("评价内容不能为空")
	}
	o, err := order.GetByNo(db, orderNo)
	if err != nil || o.UserID != userID {
		return errors.New("订单不存在")
	}
	if o.Status != order.StatusCompleted {
		return errors.New("只有已完成的订单可以评价")
	}
	inOrder := false
	for _, it := range o.Items {
		var pid int64
		err := db.QueryRow(`SELECT product_id FROM skus WHERE id=?`, it.SKUID).Scan(&pid)
		if err == nil && pid == productID {
			inOrder = true
			break
		}
	}
	if !inOrder {
		return errors.New("该商品不在此订单中")
	}
	_, err = db.Exec(`INSERT INTO reviews(order_id,user_id,product_id,rating,body,status,created_at) VALUES(?,?,?,?,?,'pending',?)`,
		o.ID, userID, productID, rating, body, time.Now().Unix())
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return errors.New("这个订单对该商品已经评价过了")
	}
	return err
}
```

三道规则：

1. **只有已完成订单能评**：没付款、没收货的订单不许评，杜绝「没买过就差评」。
2. **只能评订单里买过的商品**：逐项核对订单明细里的 SKU 所属商品，防止拿订单号给别的商品刷评价。
3. **一个订单对同一商品只能评一次**：靠 `reviews` 表的 `UNIQUE (order_id, product_id)` 约束，插入冲突翻译成友好提示。注意这里没有先查「评过没有」——和注册用户名、库存扣减一样，让数据库约束做裁判。

新评价的 `status` 是 `pending`（待审核），不会立刻出现在商品页。商品页只查已通过的评价：

```go [internal/review/review.go]
func ListApprovedByProduct(db *sql.DB, productID int64) ([]Review, error) {
	rows, err := db.Query(`SELECT r.id,r.order_id,r.user_id,r.product_id,r.rating,r.body,r.status,r.created_at,u.username
		FROM reviews r JOIN users u ON u.id=r.user_id
		WHERE r.product_id=? AND r.status='approved' ORDER BY r.id DESC`, productID)
```

管理员在后台审核页通过或拒绝，操作都写审计日志：

```go [internal/admin/admin.go]
func (h *Handler) setCommentStatus(w http.ResponseWriter, r *http.Request, status, notice string) {
	u := user.CurrentUser(r)
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err := review.SetStatus(h.DB, id, status); err != nil {
		redirectErr(w, r, "/admin/comments", err.Error())
		return
	}
	audit(h.DB, u.ID, "review."+status, fmt.Sprintf("review:%d", id), "")
	redirectNotice(w, r, "/admin/comments", notice)
}
```

评价内容是用户输入，展示时靠 `html/template` 的自动转义防 XSS：模板里 <code v-pre>{{.Body}}</code> 输出的评价正文会被转义成文本，用户写 `<script>` 也只会显示为字面字符。再加上先审后显，恶意内容有两道关卡。

订单详情页还会把「可以评价的商品」算出来（订单明细去重后的商品列表），用户点进去直接填评分和内容，不需要自己拼参数。

## 运行验证

接续前几章：订单已支付。管理员发货 → 用户确认收货 → 发表评价 → 审核通过：

```bash
B=http://127.0.0.1:8080
csrf() { grep -o 'name="csrf_token" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//'; }

# 管理员发货（订单 ID 从数据库读真实值）
OID=$(python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT id FROM orders WHERE order_no=?', ('$ON',)).fetchone()[0])")
curl -s -b admin.jar $B/admin/orders -o ao.html
T=$(csrf < ao.html)
curl -s -b admin.jar -o /dev/null -w "ship: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&tracking_no=SF123456" $B/admin/orders/$OID/ship
# 预期：303 -> /admin/orders?notice=已发货

# 用户确认收货（ON 为订单号）
curl -s -b buyer.jar "$B/orders/$ON" -o o.html
T=$(csrf < o.html)
curl -s -b buyer.jar -o /dev/null -w "confirm: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T" $B/orders/$ON/confirm
# 预期：303 -> /orders/$ON?notice=已确认收货，可以评价了

# 发表评价，审核前商品页看不到
curl -s -b buyer.jar "$B/orders/$ON" -o o.html
T=$(csrf < o.html)
curl -s -b buyer.jar -o /dev/null -w "review: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&order_no=$ON&product_id=1&rating=5&body=音质不错" $B/reviews
# 预期：303 -> /orders/$ON?notice=评价已提交，审核通过后显示
curl -s $B/products/1 | grep -c "音质不错"
# 预期：0

# 管理员审核通过后可见
curl -s -b admin.jar $B/admin/comments -o cm.html
T=$(csrf < cm.html)
curl -s -b admin.jar -o /dev/null -w "approve: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T" $B/admin/comments/1/approve
curl -s $B/products/1 | grep -c "音质不错"
# 预期：1

# 同一订单重复评价被拒
curl -s -b buyer.jar "$B/orders/$ON" -o o.html
T=$(csrf < o.html)
curl -s -b buyer.jar -o /dev/null -w "dup: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&order_no=$ON&product_id=1&rating=4&body=再评一次" $B/reviews
# 预期：303 -> /orders/$ON?err=这个订单对该商品已经评价过了
```

再验证退款全流程：先新下一笔订单并支付（用模拟渠道的确认按钮，效果与上一章的签名回调相同），再走退款：

```bash
# 下单 1 件并支付，得到已支付订单 ON2
curl -s -b buyer.jar $B/products/1 -o detail.html
T=$(csrf < detail.html)
curl -s -b buyer.jar -o /dev/null -d "csrf_token=$T&sku_id=1&qty=1" $B/cart/add
curl -s -b buyer.jar $B/checkout -o c.html
T=$(csrf < c.html)
LOC2=$(curl -s -b buyer.jar -o /dev/null -w "%{redirect_url}" \
-d "csrf_token=$T&receiver=张三&phone=13800000000&detail=测试地址1号" $B/orders)
ON2=$(echo "$LOC2" | sed 's|.*/orders/||; s|?.*||')
curl -s -b buyer.jar "$B/orders/$ON2" -o o.html
T=$(csrf < o.html)
LOC3=$(curl -s -b buyer.jar -o /dev/null -w "%{redirect_url}" -d "csrf_token=$T" $B/orders/$ON2/pay)
TN2=$(echo "$LOC3" | sed 's/.*pay=//')
curl -s -b buyer.jar "$B/orders/$ON2" -o o.html
T=$(csrf < o.html)
curl -s -b buyer.jar -o /dev/null -w "pay: %{http_code} -> %{redirect_url}\n" \
-d "csrf_token=$T&provider_trade_no=$TN2" $B/payment/mock/confirm
# 预期：303 -> /orders/$ON2?notice=支付成功

# 用户申请退款
curl -s -b buyer.jar "$B/orders/$ON2" -o o.html
T=$(csrf < o.html)
curl -s -b buyer.jar -o /dev/null -w "refund req: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&reason=不想要了" $B/orders/$ON2/refund
# 预期：303 -> /orders/$ON2?notice=退款申请已提交，等待管理员审核

# 管理员审核通过（订单 ID 从数据库读真实值）
OID2=$(python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT id FROM orders WHERE order_no=?', ('$ON2',)).fetchone()[0])")
curl -s -b admin.jar "$B/admin/orders?status=refunding" -o ao.html
T=$(csrf < ao.html)
curl -s -b admin.jar -o /dev/null -w "refund approve: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T" $B/admin/orders/$OID2/refund-approve
# 预期：303 -> /admin/orders?notice=退款已完成，库存已恢复

python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT status FROM orders WHERE order_no=?', ('$ON2',)).fetchall())
print('stock:', db.execute('SELECT stock FROM skus').fetchone())
print('refunds:', db.execute('SELECT amount_cents, status FROM refunds').fetchall())
"
# 预期：status=refunded，库存比退款前多 1（该订单买了 1 件），refunds 有一行 approved
```

## 用到的示例知识点

- [错误处理](/errors)：状态机拒绝非法流转时的错误传递
- [结构体](/structs)：`Review` 结构体与联表查询的扫描
- [切片](/slices)：订单明细遍历与可评价商品去重
- [Map](/maps)：订单详情页用 map 对商品去重
- [文本模板](/text-templates)：评价列表渲染与自动转义
- [时间](/time)：发货、完成时间戳的写入
- [日志](/logging)：审核与退款操作的审计记录（第 8 章展开）
- [HTTP 服务端](/http-servers)：后台审核页与用户侧操作 handler

## 小结

- 发货、确认收货都走状态机：非法状态的操作被 `TransitionTx` 直接拒绝
- 退款两段式：申请进 refunding，审核时在一个事务里完成流转、写退款记录、恢复库存与优惠券
- 退款必须对应已支付记录且金额不超过实付
- 评价三道规则：已完成订单、订单内商品、唯一约束防重复
- 评价先审后显，配合模板自动转义，恶意内容过不了两道关卡
