---
title: 商品与库存：目录、原子扣减防超卖
description: 商品按分类组织、按 SKU 卖货；库存扣减用一条带条件的 UPDATE 完成，检查与扣减不可分割，从根上杜绝超卖。
---

# 商品与库存：目录、原子扣减防超卖

商品是商城的货架。这一章讲三件事：商品和 SKU 怎么建模、列表页怎么查、库存怎么扣。其中库存扣减是全站最关键的一行 SQL——写错了就会超卖：库存只剩 1 件，两个用户同时下单都成功，仓库发不出货。

## 本章目标

- 商品（Product）与规格（SKU）的两级建模：价格和库存挂在 SKU 上
- 列表页一条 SQL 查出商品、最低价和总库存，支持分类筛选和关键词搜索
- 商品上架/下架状态控制前台可见性
- 原子库存扣减：条件 UPDATE 把「检查」和「扣减」合成一步
- 用并发测试证明：10 个人抢最后 1 件，恰好 1 人成功

## 建模：商品是「款」，SKU 是「件」

一件商品（比如「无线耳机 Pro」）有多个规格（黑色、白色），每个规格有自己的价格和库存。数据模型拆成两张表：

```go [internal/catalog/product.go]
type Product struct {
	ID          int64
	CategoryID  int64
	Title       string
	Description string
	Status      string
	CreatedAt   int64
	SKUs        []SKU
}
```

```go [internal/catalog/sku.go]
type SKU struct {
	ID         int64
	ProductID  int64
	Spec       string
	PriceCents int64
	Stock      int
}
```

`Product` 管展示信息（标题、描述、分类、上下架状态），`SKU` 管交易信息（规格名、价格、库存）。购物车、订单明细里引用的都是 SKU——买家买的永远是某个具体规格。价格用整数分（`PriceCents`），库存用整数件数。

商品状态只有两个：`draft`（草稿）和 `published`（已上架）。前台只展示已上架商品，详情页查到草稿直接当不存在：

```go [internal/catalog/product.go]
func GetPublishedProduct(db *sql.DB, id int64) (*Product, error) {
	p, err := GetProduct(db, id)
	if err != nil {
		return nil, err
	}
	if p.Status != "published" {
		return nil, sql.ErrNoRows
	}
	return p, nil
}
```

草稿商品的详情 URL 返回 404 而不是 403——不泄露「这个 ID 有个未发布商品」的信息。`GetProduct` 会把该商品的全部 SKU 一并查出挂到 `p.SKUs`，详情页直接渲染规格单选列表。

## 列表查询：一条 SQL 搞定聚合

列表页每个商品要显示最低价和总库存（所有 SKU 的聚合），还要支持按分类筛选、按关键词搜索。做法是 LEFT JOIN 后 GROUP BY 聚合：

```go [internal/catalog/product.go]
func ListPublished(db *sql.DB, categoryID int64, keyword string) ([]ListItem, error) {
	q := `SELECT p.id,p.category_id,p.title,p.description,p.status,p.created_at,
		COALESCE(MIN(s.price_cents),0), COALESCE(SUM(s.stock),0)
		FROM products p LEFT JOIN skus s ON s.product_id=p.id
		WHERE p.status='published'`
	var args []any
	if categoryID > 0 {
		q += ` AND p.category_id=?`
		args = append(args, categoryID)
	}
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		q += ` AND p.title LIKE ?`
		args = append(args, "%"+keyword+"%")
	}
	q += ` GROUP BY p.id ORDER BY p.id DESC`
	rows, err := db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ListItem
	for rows.Next() {
		var it ListItem
		if err := rows.Scan(&it.ID, &it.CategoryID, &it.Title, &it.Description, &it.Status, &it.CreatedAt, &it.MinPriceCents, &it.TotalStock); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}
```

要点：

- `MIN(s.price_cents)` 是「起售价」，`SUM(s.stock)` 是总库存。`COALESCE(...,0)` 处理商品还没有 SKU 的情况（聚合结果为 NULL）。
- LEFT JOIN 而不是 JOIN：没有 SKU 的已上架商品也出现在列表里（库存显示 0），而不是悄悄消失。
- 可选条件用「拼 SQL 片段 + 收集参数」的方式加，但参数永远走 `?` 占位符绑定，不拼进 SQL 字符串——关键词里带引号也只是普通字符串，不构成注入。
- `ListItem` 嵌入了 `Product` 再加两个聚合字段，模板里可以平铺访问。

`rows.Err()` 在循环后检查——`rows.Next()` 返回 false 可能是读完了，也可能是中途出错，不查 `Err()` 会把错误吞掉，这是 `database/sql` 的经典坑。

详情页和购物车需要「SKU + 所属商品信息」的组合查询，`catalog` 包提供了一个共享的扫描函数：

```go [internal/catalog/sku.go]
const detailSQL = `SELECT s.id,s.product_id,s.spec,s.price_cents,s.stock,p.title,p.status
	FROM skus s JOIN products p ON p.id=s.product_id WHERE s.id=?`

func GetSKUDetail(db *sql.DB, skuID int64) (*SKUDetail, error) {
	return scanDetail(db.QueryRow(detailSQL, skuID))
}

func GetSKUDetailTx(tx *sql.Tx, skuID int64) (*SKUDetail, error) {
	return scanDetail(tx.QueryRow(detailSQL, skuID))
}
```

同一个查询提供两个入口：普通版走连接池，事务版走 `*sql.Tx`。结账时必须用事务版——在结账事务里读到的价格和状态才是事务一致的快照（第 5 章）。

## 库存扣减：条件 UPDATE 是全部秘密

先看错误写法为什么错：

```go
// 错误示范：先查库存，再扣减（本仓库没有这段代码）
var stock int
db.QueryRow(`SELECT stock FROM skus WHERE id=?`, skuID).Scan(&stock)
if stock >= qty {
	db.Exec(`UPDATE skus SET stock = stock - ? WHERE id=?`, qty, skuID)
}
```

两个请求同时进来：都读到库存 1，都通过检查，都执行扣减——库存变 -1，超卖了。问题在于「检查」和「扣减」是两步，中间有竞态窗口。加事务也救不了这种写法（默认隔离级别下两个事务可以都读到旧值），除非用 `SELECT ... FOR UPDATE` 锁行——而 SQLite 根本没有行锁。

正确写法是把检查写进 UPDATE 的 WHERE 条件，让数据库在一条语句内完成判断和修改：

```go [internal/inventory/inventory.go]
var ErrInsufficientStock = errors.New("库存不足")

// DecrementTx atomically deducts stock. It never reads stock first:
// the conditional UPDATE is the check.
func DecrementTx(tx *sql.Tx, skuID int64, qty int) error {
	res, err := tx.Exec(`UPDATE skus SET stock = stock - ? WHERE id = ? AND stock >= ?`, qty, skuID, qty)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrInsufficientStock
	}
	return nil
}
```

`UPDATE ... SET stock = stock - ? WHERE id = ? AND stock >= ?`：只有库存足够时这行才会被更新。单条 SQL 语句的执行是原子的——SQLite（以及任何关系数据库）保证一条 UPDATE 要么整体生效、要么不生效，不存在「两个请求同时看到 stock=1 然后都扣成功」的中间状态。影响行数为 0 就说明库存不足，返回哨兵错误，上层据此回滚整个下单事务。

还有两道保险：`skus.stock` 列有 `CHECK (stock >= 0)` 约束，就算代码有 bug 也写不进负数；连接池限制单连接（第 1 章）让写事务串行执行，但注意——单连接只是降低了锁冲突，条件 UPDATE 才是正确性的来源。换到连接池多连接的数据库（如 PostgreSQL）上，这个模式同样成立。

库存恢复是对称操作，取消订单、超时取消、退款时调用：

```go [internal/inventory/inventory.go]
func RestoreTx(tx *sql.Tx, skuID int64, qty int) error {
	_, err := tx.Exec(`UPDATE skus SET stock = stock + ? WHERE id = ?`, qty, skuID)
	return err
}
```

注意 `RestoreTx` 的参数顺序：`qty` 是第一个 `?`（SET 子句），`skuID` 是第二个。写 SQL 时参数顺序必须和占位符出现顺序一致，这是手写 SQL 时最容易翻车的地方，写完务必数一遍。

两个函数都只接受 `*sql.Tx`，不接受 `*sql.DB`——从类型上强制调用方在事务内使用。扣了库存却没写成订单、或者订单取消了却没加回库存，都是数据不一致；把它们放进同一个事务，要么全成、要么全回滚。

## 并发测试：10 个人抢 1 件

防超卖不能靠推理，要靠测试。仓库里有一个专门的并发测试：

```go [internal/order/checkout_test.go]
// 10 concurrent checkouts racing for the last unit: exactly one succeeds.
func TestConcurrentCheckoutNoOversell(t *testing.T) {
	db := testDB(t)
	skuID := seedSKU(t, db, 5000, 1)
	const buyers = 10
	userIDs := make([]int64, buyers)
	for i := 0; i < buyers; i++ {
		userIDs[i] = seedUser(t, db, fmt.Sprintf("buyer%d", i))
		if _, err := db.Exec(`INSERT INTO carts(user_id,sku_id,qty) VALUES(?,?,1)`, userIDs[i], skuID); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	results := make(chan error, buyers)
	for i := 0; i < buyers; i++ {
		wg.Add(1)
		go func(uid int64) {
			defer wg.Done()
			_, err := Checkout(db, uid, "张三 13800000000 测试地址", "")
			results <- err
		}(userIDs[i])
	}
	wg.Wait()
	close(results)
	success := 0
	for err := range results {
		if err == nil {
			success++
		}
	}
	if success != 1 {
		t.Fatalf("expected exactly 1 successful checkout, got %d", success)
	}
	if got := stockOf(t, db, skuID); got != 0 {
		t.Fatalf("expected stock 0, got %d", got)
	}
	var orders int
	if err := db.QueryRow(`SELECT COUNT(*) FROM orders`).Scan(&orders); err != nil {
		t.Fatal(err)
	}
	if orders != 1 {
		t.Fatalf("expected exactly 1 order, got %d", orders)
	}
}
```

10 个 goroutine 同时对库存为 1 的 SKU 下单，断言三件事：恰好 1 个成功、库存恰好归零、订单表恰好 1 行。失败的那 9 个事务整单回滚，购物车、优惠券、库存都不留痕迹。测试用的数据库连接池开了 4 个连接（`testDB` 里 `SetMaxOpenConns(4)`），比生产环境的单连接更苛刻——在更强的并发下依然不超卖，说明正确性来自条件 UPDATE 本身，而不是连接数限制。

## 运行验证

先跑并发测试：

```bash
go test ./internal/order/ -run TestConcurrentCheckoutNoOversell -v
# 预期：--- PASS: TestConcurrentCheckoutNoOversell
```

再在运行中的商城里上架一个商品（管理员登录后）：

```bash
B=http://127.0.0.1:8080
csrf() { grep -o 'name="csrf_token" value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//'; }

curl -s -c admin.jar $B/login -o login.html
T=$(csrf < login.html)
curl -s -b admin.jar -c admin.jar -o /dev/null -d "csrf_token=$T&username=admin&password=admin123" $B/login

curl -s -b admin.jar $B/admin/products -o prods.html
T=$(csrf < prods.html)
curl -s -b admin.jar -o /dev/null -w "create: %{http_code} -> %{redirect_url}\n" \
  -d "csrf_token=$T&new_category=数码&title=无线耳机 Pro&description=测试商品&status=published&sku_spec=黑色&sku_price_yuan=129.00&sku_stock=10" \
  $B/admin/products
# 预期：303 -> /admin/products?notice=商品已保存

curl -s $B/ | grep -o "无线耳机 Pro"
# 预期：无线耳机 Pro（前台列表可见）

curl -s "$B/?q=耳机" | grep -c "无线耳机 Pro"
# 预期：1（关键词搜索命中）

curl -s $B/products/1 | grep -o "黑色 - ¥129.00（库存 10）"
# 预期：黑色 - ¥129.00（库存 10）（价格按分存储、按元展示）
```

## 用到的示例知识点

- [结构体](/structs)：`Product`、`SKU`、`ListItem` 的建模与嵌入
- [切片](/slices)：查询结果收集与遍历
- [错误处理](/errors)：哨兵错误 `ErrInsufficientStock` 与 `errors.Is`
- [协程](/goroutines)：并发测试里的 10 个下单 goroutine
- [通道](/channels)：用 channel 收集并发下单结果
- [WaitGroup](/waitgroups)：等待全部 goroutine 结束再断言
- [测试与基准测试](/testing-and-benchmarking)：`go test` 的组织与 `t.Fatal`
- [互斥锁](/mutexes)：理解竞态窗口为什么需要原子操作（本章用数据库原子性代替锁）
- [原子计数器](/atomic-counters)：「检查与修改不可分割」的同一思想
- [HTTP 服务端](/http-servers)：列表页与详情页 handler

## 小结

- 商品管展示、SKU 管交易；购物车和订单引用的都是 SKU
- 列表页用一条 JOIN + GROUP BY 查询拿到最低价和总库存，参数全部走占位符
- 防超卖的核心是条件 UPDATE：`stock >= ?` 写进 WHERE，影响行数为 0 即库存不足
- 扣减和恢复都只接受 `*sql.Tx`，从类型上强制事务内使用
- 并发测试用 10 个 goroutine 抢最后 1 件，断言恰好 1 人成功——正确性来自 SQL 原子性，不靠运气
