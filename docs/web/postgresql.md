---
title: "PostgreSQL 实战"
description: "用 database/sql + pgx 连接 PostgreSQL：连接池、$1 占位符、jsonb、事务与 SQLite 选型对比。所有代码均已实跑验证。"
---

# PostgreSQL 实战

> 上一章的 database/sql 以 MySQL 为主例。这一章把同一套 database/sql 接口落到 PostgreSQL 上：连接池怎么配、占位符有什么不同、jsonb 与 timestamptz 怎么用、事务怎么写，以及什么时候该用 PostgreSQL、什么时候 SQLite 就够了。本章所有代码都在 PostgreSQL 16 上实跑通过。

## 本章目标

- 用 pgx 驱动通过 database/sql 连接 PostgreSQL
- 配置连接池的三个关键参数
- 掌握 $1 占位符与 RETURNING 写法
- 使用 jsonb 与 timestamptz 类型
- 在事务里做原子库存扣减
- 判断 SQLite 与 PostgreSQL 的选型边界

## 1. 驱动与连接

Go 连接 PostgreSQL 的主流驱动是 pgx。通过它的 `stdlib` 适配层，pgx 可以注册为 database/sql 驱动，这样上一章学的所有接口（`QueryContext`、`ExecContext`、事务）原样可用：

```go [main.go]
import (
	"database/sql"

	_ "github.com/jackc/pgx/v5/stdlib"
)

db, err := sql.Open("pgx", "postgres://user:pass@localhost:5432/shop")
```

连接串是 URL 形式：`postgres://用户:密码@主机:端口/数据库名`。生产环境把连接串放进环境变量，不要写死在代码里。

## 2. 连接池：三个关键参数

database/sql 自带连接池，但默认配置不适合生产。三个参数决定池的行为：

```go [main.go]
db.SetMaxOpenConns(25)                 // 最多同时打开 25 条连接
db.SetMaxIdleConns(5)                  // 空闲时保留 5 条
db.SetConnMaxLifetime(30 * time.Minute) // 连接最长存活 30 分钟后回收
```

- `MaxOpenConns` 太大：每个连接在 PostgreSQL 侧都是一个进程，几百条连接就能拖垮数据库。25 是中小型应用的合理起点，多实例部署时按「实例数 × 池大小 ≤ 数据库上限」反推。
- `ConnMaxLifetime` 必须设：负载均衡切换、数据库重启后，旧连接会变成僵尸连接，靠生命周期回收兜底。
- 打开连接后先 `PingContext` 验证，不要等到第一个查询才发现连不上。

## 3. 占位符与 RETURNING

PostgreSQL 用 `$1、$2` 编号占位符（SQLite 与 MySQL 用 `?`）。从 SQLite 迁移时，这是 SQL 层最常见的改动点：

```go [main.go]
// SQLite 写法: INSERT INTO users (name) VALUES (?)   -- 再用 LastInsertId()
// PostgreSQL 写法:
var userID int64
err = db.QueryRowContext(ctx,
	`INSERT INTO users (name) VALUES ($1) RETURNING id`, "Akira").Scan(&userID)
```

`RETURNING id` 让插入语句直接返回自增主键，一条语句完成「插入 + 取 ID」，比先插入再查更可靠（并发下不会串号）。PostgreSQL 没有 `LastInsertId`，迁移时必须改成 RETURNING。

## 4. PostgreSQL 特有类型

两个在 Web 开发里最常用的类型：

**timestamptz**：带时区的时间戳。数据库内部统一存 UTC，读出时按会话时区转换。所有时间列都用它，不要用不带时区的 timestamp——跨时区部署时后者必然出错。

**jsonb**：二进制 JSON，可建索引、可按字段查询。适合存「结构不固定、但需要查询」的属性：

```go [main.go]
_, err = db.ExecContext(ctx, `
	CREATE TABLE products (
		id    BIGSERIAL PRIMARY KEY,
		name  TEXT NOT NULL,
		stock INT  NOT NULL CHECK (stock >= 0),
		attrs JSONB NOT NULL DEFAULT '{}'
	)`)

// ->> 提取 jsonb 字段为文本
var color string
err = db.QueryRowContext(ctx,
	`SELECT attrs->>'color' FROM products WHERE id = $1`, productID).Scan(&color)
```

`BIGSERIAL` 是自增 64 位整数主键。`CHECK (stock >= 0)` 把「库存不能为负」写进数据库约束，作为应用层逻辑之外的最后一道防线。

## 5. 原子扣减与事务

商城防超卖的核心写法——条件更新——在 PostgreSQL 上原样成立：

```go [main.go]
res, err := db.ExecContext(ctx,
	`UPDATE products SET stock = stock - $1 WHERE id = $2 AND stock >= $1`, 3, productID)
n, _ := res.RowsAffected() // n == 0 表示库存不足
```

多步操作要放进事务，要么全成功要么全回滚：

```go [main.go]
tx, err := db.BeginTx(ctx, nil)
if err != nil {
	log.Fatal(err)
}
if _, err := tx.ExecContext(ctx,
	`UPDATE products SET stock = stock - $1 WHERE id = $2 AND stock >= $1`, 2, productID); err != nil {
	tx.Rollback()
	log.Fatalf("tx decrement: %v", err)
}
if _, err := tx.ExecContext(ctx,
	`INSERT INTO orders (user_id, product_id, qty) VALUES ($1, $2, $3)`,
	userID, productID, 2); err != nil {
	tx.Rollback()
	log.Fatalf("tx order: %v", err)
}
if err := tx.Commit(); err != nil {
	log.Fatalf("commit: %v", err)
}
```

PostgreSQL 默认隔离级别是 Read Committed：并发事务看不到对方未提交的数据，条件更新靠行锁串行化，上面的防超卖写法在并发下依然正确。SQLite 的 WAL 模式是单写者模型——写事务全局排队，简单但写并发上限低；这正是两者最本质的差别。

## 6. 从 SQLite 搬数据

迁移的数据搬运不需要专门工具，Go 程序逐行读、批量写即可。关键是：整个搬运放进一个事务，中途失败全部回滚，不留半成品数据：

```go [main.go]
rows, err := lite.QueryContext(ctx, `SELECT name, stock FROM legacy_products ORDER BY id`)
// ... 在单个 PG 事务中逐行 INSERT，全部成功后 Commit
```

实跑输出（PostgreSQL 16.16）：

```text
connected, pool configured
user=1 product=1
attrs color: 黑色
decrement rows affected: 1
transaction committed
final stock (expect 5): 5
migrated 2 products from SQLite to PostgreSQL
ALL CHECKS PASSED
```

## 7. 选型：SQLite 还是 PostgreSQL

| 维度 | SQLite | PostgreSQL |
| --- | --- | --- |
| 部署 | 单文件，零运维 | 独立服务，需备份与监控 |
| 写并发 | 单写者（WAL 下写事务排队） | 多写者，行级锁 |
| 多实例 | 多进程可共享同一文件，但写事务串行化，不适合多实例高并发写 | 天然支持 |
| 类型 | 动态类型，亲和性转换 | 严格类型，jsonb/数组/范围类型 |
| 适合 | 单机应用、桌面/嵌入式、读多写少 | 多实例 Web 服务、写并发高、数据量大 |

经验法则：单实例部署、写并发不高时 SQLite 更简单也足够快；一旦需要多实例部署、或写事务开始排队成为瓶颈，就迁 PostgreSQL。本站的商城实战最后一章会把 go-shop 实际迁一遍。

## 练习

1. 把本章程序的 `MaxOpenConns` 改成 1，用 10 个 goroutine 并发下单，观察耗时变化并解释原因。
2. 给 products 表的 attrs 建一个 GIN 索引，用 `attrs @> '{"color":"黑色"}'` 查询并用 EXPLAIN 看执行计划。
3. 把事务里的订单插入改成引用不存在的 user_id，验证外键约束触发回滚后库存不变。

## 对应示例

- [错误处理](/errors)：事务失败时的错误传播与回滚
- [互斥锁](/mutexes)：数据库行锁与应用层锁的取舍
- [原子计数器](/atomic-counters)：条件更新与原子操作的关系

## 参考资料

- [pgx 驱动文档](https://github.com/jackc/pgx)
- [PostgreSQL 官方文档：事务隔离](https://www.postgresql.org/docs/current/transaction-iso.html)
- [database/sql 官方教程](https://go.dev/doc/database/)
