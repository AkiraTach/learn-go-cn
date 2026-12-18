---
title: 购物车与优惠券
description: 购物车用 UPSERT 合并同款商品，展示时实时标注不可用项；优惠券分预览与核销两步，核销同样用条件 UPDATE 防超发，金额计算全部整数分。
---

# 购物车与优惠券

购物车是下单前的暂存区，优惠券是结算时的减价手段。这一章讲两件事：购物车如何存、如何展示；优惠券如何校验和核销。贯穿其中的金额规则先立好：**所有金额用整数分计算**，优惠封顶、运费门槛按商品金额判定。

## 本章目标

- 购物车加购用 UPSERT：同款商品重复加入时数量累加，不产生重复行
- 购物车展示时实时检查每项可用性（下架、库存不足），不可用项不计入总价
- 优惠券四要素校验：存在、未过期、达到门槛、还有剩余次数
- 预览不消耗、核销才消耗；核销用条件 UPDATE 防并发超发
- 金额计算：优惠封顶、满 99 元免运费、应付 = 商品 − 优惠 + 运费

## 购物车存储：一行一个 SKU

购物车表只有四个字段：`id`、`user_id`、`sku_id`、`qty`，外加 `UNIQUE (user_id, sku_id)` 约束。加购用 SQLite 的 UPSERT 语法：

```go [internal/cart/cart.go]
func Add(db *sql.DB, userID, skuID int64, qty int) error {
	if qty <= 0 {
		return errors.New("数量必须大于0")
	}
	d, err := catalog.GetSKUDetail(db, skuID)
	if err != nil {
		return errors.New("商品不存在")
	}
	if d.ProductStatus != "published" {
		return errors.New("商品已下架")
	}
	_, err = db.Exec(`INSERT INTO carts(user_id,sku_id,qty) VALUES(?,?,?)
		ON CONFLICT(user_id,sku_id) DO UPDATE SET qty = qty + excluded.qty`, userID, skuID, qty)
	return err
}
```

`ON CONFLICT(user_id,sku_id) DO UPDATE SET qty = qty + excluded.qty`：冲突时（该用户购物车里已有这个 SKU）不插入新行，而是把数量加上去。`excluded.qty` 指「本来要插入的那行的 qty」。一条语句完成「有则累加、无则插入」，不需要先查后写，也就没有并发下查到不存在、双双插入的竞态。

注意加购时只校验商品存在且已上架，**不校验库存**。这是有意的：购物车是暂存区，用户可以先加购再决定，库存以结账那一刻为准（第 5 章结账事务里重新校验并原子扣减）。购物车里放着库存不足的商品是常态，展示时标注出来即可。

数量更新有个小约定：改成 0 或负数等于删除。

```go [internal/cart/cart.go]
func UpdateQty(db *sql.DB, userID, skuID int64, qty int) error {
	if qty <= 0 {
		return Remove(db, userID, skuID)
	}
	_, err := db.Exec(`UPDATE carts SET qty=? WHERE user_id=? AND sku_id=?`, qty, userID, skuID)
	return err
}
```

## 购物车展示：实时标注可用性

购物车页要把每一项的商品信息、单价、小计都查出来，还要标出「已下架」「库存不足」的项。`Detailed` 函数逐项组装：

```go [internal/cart/cart.go]
func Detailed(db *sql.DB, userID int64) ([]DetailedItem, int64, error) {
	items, err := List(db, userID)
	if err != nil {
		return nil, 0, err
	}
	var out []DetailedItem
	var goods int64
	for _, it := range items {
		di := DetailedItem{Item: it, Available: true}
		d, err := catalog.GetSKUDetail(db, it.SKUID)
		if err != nil {
			di.Available = false
			di.Problem = "商品已不存在"
			out = append(out, di)
			continue
		}
		di.Detail = d
		di.LineCents = d.PriceCents * int64(it.Qty)
		if d.ProductStatus != "published" {
			di.Available = false
			di.Problem = "商品已下架"
		} else if d.Stock < it.Qty {
			di.Available = false
			di.Problem = "库存不足"
		}
		if di.Available {
			goods += di.LineCents
		}
		out = append(out, di)
	}
	return out, goods, nil
}
```

不可用项照常展示（带 `Problem` 原因），但不计入 `goods` 商品总价。结算页也用这个函数——用户看到的总价只包含能买的商品。这里逐项查 SKU 详情是 N+1 查询，购物车通常个位数项，完全可接受；真要优化可以改成一条 JOIN，但可读性优先。

价格以**当前 SKU 价格**为准计算，不存加购时的价格。商品调价后购物车总价随之变化，结账时再按事务内读到的价格定稿（第 5 章）。这是主流电商的做法：购物车价格是「参考价」，订单价格是成交价快照。

## 优惠券模型

优惠券四个要素：满减门槛、优惠金额、总次数、过期时间。

```go [internal/promotion/coupon.go]
type Coupon struct {
	ID             int64
	Code           string
	ThresholdCents int64
	DiscountCents  int64
	TotalStock     int
	UsedStock      int
	ExpiresAt      int64
}
```

校验逻辑集中在一个函数里，预览和核销共用：

```go [internal/promotion/coupon.go]
func validate(c *Coupon, goodsCents, now int64) error {
	if c.ExpiresAt <= now {
		return errors.New("优惠券已过期")
	}
	if goodsCents < c.ThresholdCents {
		return errors.New("未达到优惠券使用门槛")
	}
	if c.UsedStock >= c.TotalStock {
		return errors.New("优惠券已用完")
	}
	return nil
}

func capDiscount(discount, goodsCents int64) int64 {
	if discount > goodsCents {
		return goodsCents
	}
	return discount
}
```

`capDiscount` 给优惠封顶：优惠金额不能超过商品总价，防止出现负数应付（满 100 减 20 的券用在 100 元商品上没问题，但管理员可能配出「满 0 减 500」这种券，封顶保证最多免单、不会倒找钱）。

## 预览与核销：两步走

结算页输入优惠码时先**预览**——只校验、算出优惠金额，不消耗次数：

```go [internal/promotion/coupon.go]
// Preview validates a coupon without consuming it. Returns the discount.
func Preview(db *sql.DB, code string, goodsCents int64) (int64, error) {
	c, err := scanCoupon(db.QueryRow(`SELECT id,code,threshold_cents,discount_cents,total_stock,used_stock,expires_at FROM coupons WHERE code=?`, strings.TrimSpace(code)))
	if err != nil {
		return 0, ErrCouponInvalid
	}
	if err := validate(c, goodsCents, time.Now().Unix()); err != nil {
		return 0, err
	}
	return capDiscount(c.DiscountCents, goodsCents), nil
}
```

真正下单时在结账事务里**核销**。核销的关键还是条件 UPDATE，和库存扣减同一种手法：

```go [internal/promotion/coupon.go]
// UseTx validates and consumes one coupon use inside tx.
func UseTx(tx *sql.Tx, code string, goodsCents int64) (couponID int64, discount int64, err error) {
	now := time.Now().Unix()
	c, err := scanCoupon(tx.QueryRow(`SELECT id,code,threshold_cents,discount_cents,total_stock,used_stock,expires_at FROM coupons WHERE code=?`, strings.TrimSpace(code)))
	if err != nil {
		return 0, 0, ErrCouponInvalid
	}
	if err := validate(c, goodsCents, now); err != nil {
		return 0, 0, err
	}
	res, err := tx.Exec(`UPDATE coupons SET used_stock = used_stock + 1 WHERE id=? AND used_stock < total_stock AND expires_at > ?`, c.ID, now)
	if err != nil {
		return 0, 0, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return 0, 0, ErrCouponInvalid
	}
	return c.ID, capDiscount(c.DiscountCents, goodsCents), nil
}
```

为什么校验之后还要在 UPDATE 里重复写 `used_stock < total_stock AND expires_at > ?`？因为 `validate` 读到的是某一时刻的快照：两个用户同时用最后一张券，两个事务的 `validate` 都可能读到 `UsedStock=0`（都通过），然后都执行 `used_stock + 1`——超发。条件 UPDATE 把「还有剩余」这个判断和自增绑成原子操作：只有一个事务能把 `used_stock` 从 `total_stock-1` 推到 `total_stock`，另一个的影响行数为 0，核销失败、整单回滚。过期条件同理，防止校验通过后、提交前恰好过期的边界情况。

订单取消、超时、退款时要把核销掉的次数还回去：

```go [internal/promotion/coupon.go]
func ReleaseTx(tx *sql.Tx, couponID int64) error {
	_, err := tx.Exec(`UPDATE coupons SET used_stock = used_stock - 1 WHERE id=? AND used_stock > 0`, couponID)
	return err
}
```

`used_stock > 0` 条件防止减成负数（重复释放时无副作用）。

## 金额计算：运费与应付

结算金额由一个纯函数计算，方便单测：

```go [internal/order/order.go]
func CalculateTotals(goodsCents, discountCents int64) (shippingCents, payCents int64) {
	if discountCents > goodsCents {
		discountCents = goodsCents
	}
	if goodsCents >= FreeShippingThresholdCents {
		shippingCents = 0
	} else {
		shippingCents = ShippingFeeCents
	}
	payCents = goodsCents - discountCents + shippingCents
	return shippingCents, payCents
}
```

规则：商品金额满 9900 分（99 元）免运费，否则运费 1000 分（10 元）。注意免运费按**优惠前的商品金额**判定——用了优惠券把实付拉到 99 元以下，依然免运费。这是个业务选择，写死在函数里并配了边界测试：9899 分收运费、9900 分免运费、优惠超过商品金额时封顶。这些边界值在 `TestCalculateTotals` 里逐个断言（第 5 章会看到）。

结算页 handler 把这些拼起来展示：

```go [internal/order/handler.go]
	couponCode := strings.TrimSpace(r.URL.Query().Get("coupon_code"))
	var discount int64
	couponErr := ""
	if couponCode != "" {
		discount, err = promotion.Preview(h.DB, couponCode, goods)
		if err != nil {
			couponErr = err.Error()
			discount = 0
		}
	}
	shipping, pay := CalculateTotals(goods, discount)
```

预览失败不报错中断，而是把原因显示在结算页（`couponErr`）、优惠按 0 计算——用户输错优惠码时应该看到提示并能继续改，而不是被踢回购物车。

## 运行验证

沿用前两章的环境（管理员已创建「无线耳机 Pro」黑色 ¥129.00、库存 10，并创建优惠券 `WELCOME20`：满 100 减 20）。优惠券的创建命令：

```bash
curl -s -b admin.jar $B/admin/coupons -o coupons.html
T=$(csrf < coupons.html)
curl -s -b admin.jar -o /dev/null -w "coupon: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&code=WELCOME20&threshold_yuan=100&discount_yuan=20&total_stock=100&expires_date=2027-12-31" \
  $B/admin/coupons
# 预期：303 -> /admin/coupons?notice=优惠券已创建
```

买家加购 2 件并预览优惠：

```bash
curl -s -b buyer.jar $B/products/1 -o detail.html
T=$(csrf < detail.html)
curl -s -b buyer.jar -o /dev/null -w "add: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&sku_id=1&qty=2" $B/cart/add
# 预期：303 -> /cart

curl -s -b buyer.jar "$B/checkout?coupon_code=WELCOME20" -o checkout.html
grep -oE "¥[0-9]+\.[0-9]{2}" checkout.html | head -6
# 预期包含：¥129.00（单价）、¥258.00（商品金额）、¥20.00（优惠）、¥0.00（运费，满99免邮）

curl -s -b buyer.jar "$B/checkout?coupon_code=NOPE" | grep -o "优惠券不可用"
# 预期：优惠券不可用（预览失败只提示，不中断结算页）
```

验证 UPSERT 累加：再加购 1 件，购物车数量应为 3 而不是出现两行：

```bash
curl -s -b buyer.jar $B/products/1 -o detail.html
T=$(csrf < detail.html)
curl -s -b buyer.jar -o /dev/null -d "csrf_token=$T&sku_id=1&qty=1" $B/cart/add
python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT sku_id, qty FROM carts').fetchall())
"
# 预期：[(1, 3)] —— 一行，数量累加
```

把数量改回 2（下一章按下单 2 件做验证）：

```bash
curl -s -b buyer.jar $B/cart -o cart.html
T=$(csrf < cart.html)
curl -s -b buyer.jar -o /dev/null -d "csrf_token=$T&sku_id=1&qty=2" $B/cart/update
python3 -c "
import sqlite3
db = sqlite3.connect('shop.db')
print(db.execute('SELECT sku_id, qty FROM carts').fetchall())
"
# 预期：[(1, 2)]
```

金额边界用单元测试验证：

```bash
go test ./internal/order/ -run TestCalculateTotals -v
# 预期：--- PASS: TestCalculateTotals（覆盖 9899/9900/9901 三个边界）
```

## 用到的示例知识点

- [Map](/maps)：购物车与优惠券的结构化数据组织（本章以结构体为主）
- [结构体](/structs)：`DetailedItem` 嵌入 `Item` 的组合方式
- [切片](/slices)：购物车明细的收集与遍历
- [错误处理](/errors)：哨兵错误 `ErrCouponInvalid` 与具体原因错误的区分
- [时间](/time)：优惠券过期时间的 Unix 秒比较
- [字符串格式化](/string-formatting)：金额展示与重定向参数
- [测试与基准测试](/testing-and-benchmarking)：金额边界的表驱动测试
- [原子计数器](/atomic-counters)：条件 UPDATE 与原子自增的思想

## 小结

- 加购用 UPSERT 一条语句完成「有则累加、无则插入」，靠唯一约束防竞态
- 购物车展示实时标注下架/库存不足，不可用项不计入总价；价格以当前 SKU 价为准
- 优惠券分预览（只校验）与核销（事务内消耗）两步，核销用条件 UPDATE 防超发
- 优惠封顶到商品金额，免运费按优惠前金额判定，全部整数分计算
- 取消、超时、退款时用 `ReleaseTx` 把优惠次数还回去
