---
title: "进阶：把商城迁到 PostgreSQL"
description: "把 go-shop 的数据层从 SQLite 迁到 PostgreSQL：驱动替换、占位符与方言差异、数据搬运与选型判断。迁移代码已实跑验证。"
---

# 进阶：把商城迁到 PostgreSQL

> 前十章的商城跑在 SQLite 上：单文件、零运维、单机部署足够。这一章把数据层迁到 PostgreSQL——不是因为 SQLite 不好，而是当部署从单机变成多实例、或写并发开始排队时，这是必经之路。迁移的每一步都已在 PostgreSQL 16 上实跑验证。原理部分见 [Web 实战：PostgreSQL 实战](/web/postgresql)，本章讲落地。

## 本章目标

- 判断商城什么时候该迁、什么时候不该迁
- 把驱动与连接串从 SQLite 换成 pgx
- 处理占位符、时间戳与自增主键的方言差异
- 用一个事务完成数据搬运，失败可回滚

## 1. 先判断：要不要迁

迁移不是升级，是换取舍。满足任一条再迁：

- **多实例部署**：两个以上的商城进程要写同一个数据库。SQLite 文件锁模型不支持多进程并发写，这是硬边界。
- **写并发排队**：WAL 模式下写事务全局串行，高峰期下单延迟被写锁拖住。
- **数据量与查询复杂度**：需要 jsonb 索引、复杂聚合、并发读写的报表查询。

反之，单机部署、写并发不高的商城留在 SQLite 完全合理：备份就是拷一个文件，故障面小得多。go-shop 现在的单机部署不需要迁——本章是为「需要的那天」准备的演练。

## 2. 驱动与连接：改动只有一处

商城打开数据库的代码在 `cmd/server/main.go`：

```go [cmd/server/main.go]
_ "modernc.org/sqlite"

// ...
db, err := sql.Open("sqlite", "file:"+dbPath+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)")
```

换成 pgx 后，`database/sql` 接口不变，各模块的查询代码一行不用动结构，只改占位符（见下一节）：

```go [cmd/server/main.go]
_ "github.com/jackc/pgx/v5/stdlib"

// ...
db, err := sql.Open("pgx", os.Getenv("DATABASE_URL"))
db.SetMaxOpenConns(25)
db.SetMaxIdleConns(5)
db.SetConnMaxLifetime(30 * time.Minute)
```

SQLite 的 `_pragma` 参数（WAL、busy_timeout、外键开关）在 PostgreSQL 没有对应物：WAL 是 PG 的默认日志机制，外键永远生效，锁等待由连接池与事务隔离处理。连接池三参数的含义见 [PostgreSQL 实战](/web/postgresql)。

## 3. 方言差异：三处必改

**占位符**：`?` 全部换成 `$1、$2…`。商城的 SQL 集中在各域包的数据函数里，用编辑器全局替换后逐条检查编号顺序。

**自增主键**：SQLite 的 `INTEGER PRIMARY KEY AUTOINCREMENT` 换成 `BIGSERIAL PRIMARY KEY`；取新 ID 从 `LastInsertId()` 换成 `RETURNING id`：

```sql
-- SQLite
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at INTEGER NOT NULL
);
-- PostgreSQL
CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

**时间戳**：商城用 Unix 秒整数存时间（`created_at INTEGER`）。迁移时有两个选择：原样保留整数列（改动最小），或换成 `timestamptz`（语义更好，但所有读写代码要改）。演练建议先保留整数跑通，再单独做时间列升级——一次迁移只做一件事。

好消息：防超卖的条件更新、订单状态机的事务边界、支付回调的唯一键幂等——这些核心 SQL 在 PostgreSQL 上语义不变，占位符换完即可。`CHECK` 约束、外键、`UNIQUE` 的写法两边一致。

## 4. 数据搬运：一个事务全搬完

搬运程序的骨架（已实跑）：从 SQLite 读行，在单个 PostgreSQL 事务里逐行插入，全部成功才提交：

```go [migrate/main.go]
rows, err := lite.QueryContext(ctx, `SELECT name, stock FROM legacy_products ORDER BY id`)
if err != nil {
	return err
}
defer rows.Close()

tx, err := pg.BeginTx(ctx, nil)
if err != nil {
	return err
}
defer tx.Rollback()

for rows.Next() {
	var name string
	var stock int
	if err := rows.Scan(&name, &stock); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO products (name, stock) VALUES ($1, $2)`, name, stock); err != nil {
		return err
	}
}
return tx.Commit()
```

实跑输出（PostgreSQL 16.16，含连接池、jsonb、原子扣减、事务与搬运的完整验证）：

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

正式迁移时按外键顺序搬表（users → categories → products → skus → orders …），搬完后重置自增序列（`SELECT setval(pg_get_serial_sequence('users','id'), (SELECT MAX(id) FROM users))`），否则新插入会撞主键。

## 5. 迁移后验证清单

1. 全部测试在 PG 上跑绿：`go test ./...`（测试里把 `sql.Open("sqlite", ...)` 换成测试库连接串）
2. 并发下单压测：10 个并发抢最后 1 件库存，恰好 1 个成功（与 SQLite 版同一断言）
3. 支付回调连发 3 次，只结算一次（幂等不变）
4. 备份演练：`pg_dump` 导出并恢复到新库，商城指向新库能正常下单

## 用到的示例知识点

- [互斥锁](/mutexes)：行锁与应用层锁的边界
- [错误处理](/errors)：事务回滚的错误传播
- [测试与基准测试](/testing-and-benchmarking)：迁移后的回归验证

## 小结

- 迁移的触发条件是多实例或写并发瓶颈，不是「PG 更高级」
- database/sql 接口不变，改动集中在驱动、占位符、主键与时间列
- 数据搬运一个事务完成，失败自动回滚
- 核心业务 SQL（防超卖、状态机、幂等）语义不变，这是当初把 SQL 收敛在各域包数据函数里的回报
