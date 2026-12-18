---
title: 部署：Docker Compose、备份、回滚
description: 部署形态是一个静态二进制加一个数据库文件；Dockerfile 用多阶段构建产出 scratch 镜像，Compose 把 80 端口映射进来，数据卷持久化；备份就是停服务后拷贝 shop.db，回滚是换回旧镜像。
---

# 部署：Docker Compose、备份、回滚

最后一章把商城送上服务器。因为模板和 SQL 都 embed 在二进制里（第 1 章），部署形态极简：一个二进制文件加一个 `shop.db`。Docker 只是给它套一个可重复的运行环境。

## 本章目标

- 理解多阶段 Dockerfile：构建阶段编译、运行阶段只留二进制
- 用 Docker Compose 部署：80 端口、环境变量文件、数据卷、自动重启
- 配置三件套：管理员账号、支付密钥、时区
- 备份与恢复：停服务后拷贝数据库文件（注意 WAL 文件）
- 回滚：保留旧镜像，切换版本不丢数据

## Dockerfile：scratch 镜像里只有二进制

```dockerfile [Dockerfile]
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /shop ./cmd/server && mkdir -p /data

FROM scratch
COPY --from=build /shop /shop
COPY --from=build --chown=10001:10001 /data /data
USER 10001:10001
ENV PORT=8080 SHOP_DB=/data/shop.db
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/shop"]
```

逐段看：

- **构建阶段**先只拷贝 `go.mod`/`go.sum` 并 `go mod download`，再拷贝源码。这样改代码时 Docker 能复用依赖下载的缓存层，构建快很多。
- `CGO_ENABLED=0` 产出纯静态二进制。`modernc.org/sqlite` 是纯 Go 实现，不需要 cgo，这是能静态编译的前提（换成 cgo 版 SQLite 驱动就做不到）。`-trimpath` 去掉构建机上的文件路径，产物可复现。
- **运行阶段用 `scratch`**——空镜像，连 shell 都没有，镜像里只有 `/shop` 二进制和一个空的 `/data` 目录。攻击面最小，镜像也最小（几十 MB）。
- `COPY --from=build --chown=10001:10001 /data /data` 预先建好数据目录并改属主，容器以非 root 用户 `10001` 运行。预建目录很关键：Docker 命名卷首次挂载时继承镜像里该目录的属主，不预建的话卷目录是 root 属主，非 root 进程写不进数据库文件。
- `VOLUME ["/data"]` 声明数据卷，数据库文件在卷里，容器删除重建不丢数据。

## Compose：一条命令起服务

```yaml [compose.yaml]
services:
  shop:
    build: .
    image: shop:latest
    ports:
      - "80:8080"
    env_file:
      - shop.env
    environment:
      PORT: "8080"
      SHOP_DB: /data/shop.db
    volumes:
      - shop-data:/data
    restart: unless-stopped

volumes:
  shop-data:
```

- 宿主机 80 端口映射到容器 8080，用户直接用域名或 IP 访问，不用带端口号。
- `restart: unless-stopped`：进程崩溃或服务器重启后自动拉起，手动停掉则不拉起。
- 命名卷 `shop-data` 挂到 `/data`，数据库文件 `/data/shop.db` 持久化在卷里。

环境变量文件从示例改起：

```bash [shop.env.example]
ADMIN_USERNAME=admin
ADMIN_PASSWORD=change-me
PAYMENT_SECRET=change-me-too
TZ=Asia/Tokyo
```

部署步骤：

```bash
cp shop.env.example shop.env
# 编辑 shop.env：ADMIN_PASSWORD 设强密码，PAYMENT_SECRET 设随机长字符串
docker compose up -d --build
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1/
# 预期：200
docker compose logs shop
# 预期：看到 shop listening addr=:8080 db=/data/shop.db，以及 admin created（首次）
```

三件套说明：

- `ADMIN_USERNAME`/`ADMIN_PASSWORD`：只在首次启动、同名用户不存在时创建管理员（第 2 章）。之后改 env 不会改密码——要换密码直接改库里该用户的 `password_hash`，或删掉用户行后重启让它重建。
- `PAYMENT_SECRET`：支付回调的 HMAC 密钥（第 6 章）。生产必须改成不可猜测的长随机串，否则任何人能伪造支付回调。
- `TZ`：容器时区。订单时间、优惠券到期日、仪表盘「今日」统计都按本地时区走（第 8 章的日期解析用 `time.Local`）。这里有个坑：scratch 镜像里没有时区数据库（zoneinfo），Go 加载 `Asia/Tokyo` 会失败并回退到 UTC，光设 `TZ=Asia/Tokyo` 不够。稳妥做法是给程序加一行 `import _ "time/tzdata"` 把时区数据库打进二进制（约 450KB），或在 Dockerfile 运行阶段拷贝 zoneinfo 文件。本商城当前代码没有这行导入——按本文部署后请实测一次优惠券到期日和仪表盘「今日」边界是否正确（UTC 与东京差 9 小时，凌晨下单最容易暴露）。

不走 Docker 也完全可以：`go build -o shop ./cmd/server` 后把二进制和环境变量放到服务器上用 systemd 拉起，数据库就是同目录的 `shop.db`。部署形态是「一个二进制 + 一个数据文件」，Docker 只是封装层。

## 备份：停服务后拷贝数据库

SQLite 备份的正确姿势是先停写入再拷贝。WAL 模式下数据库由三个文件组成：`shop.db`、`shop.db-wal`（预写日志）、`shop.db-shm`（共享内存索引）。运行中直接拷贝 `shop.db` 会漏掉还在 WAL 里没合并的事务，备份不一致。

推荐流程（短暂停机）：

```bash
docker compose down
# 注意：Compose 的卷名带项目名前缀（如 go-shop_shop-data），先查出真实卷名
VOL=$(docker volume ls -q --filter name=shop-data)
docker run --rm -v "$VOL":/data -v "$PWD":/backup alpine \
  cp /data/shop.db /backup/shop-backup-$(date +%Y%m%d).db
docker compose up -d
```

停容器时 SQLite 会做 checkpoint 把 WAL 合并进主文件，所以停机后拷 `shop.db` 一个文件就完整。不想停机的话用 SQLite 在线备份：`sqlite3 shop.db ".backup backup.db"`（需要宿主机装 sqlite3，或在临时容器里对卷执行），`.backup` 命令会生成一致性快照。

恢复就是反向操作：停服务，把备份文件拷回卷里的 `/data/shop.db`（删掉残留的 `-wal`/`-shm`），再启动。

```bash
docker compose down
VOL=$(docker volume ls -q --filter name=shop-data)
docker run --rm -v "$VOL":/data -v "$PWD":/backup alpine \
  sh -c 'cp /backup/shop-backup-20261218.db /data/shop.db && rm -f /data/shop.db-wal /data/shop.db-shm'
docker compose up -d
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1/
# 预期：200，登录后台确认订单数据回到备份时刻
```

备份频率按业务容忍度定：单商家商城每天一份足够，备份文件再同步到异地（对象存储）防服务器整机丢失。

## 回滚：换镜像不换数据

应用版本回滚只换镜像，数据卷不动：

```bash
# 发布前给当前镜像打个版本标签
docker tag shop:latest shop:v1

# 新版有问题时切回
docker compose down
docker tag shop:v1 shop:latest
docker compose up -d
```

或者用 git 回退到旧提交重新构建：

```bash
git checkout <旧提交>
docker compose up -d --build
```

两个注意点：

- **数据库结构兼容性**：本商城迁移 SQL 全是 `IF NOT EXISTS`，新版加表加列不会破坏旧版读取；但如果新版改了已有列的语义，回滚旧版可能读不懂新数据。回滚前先备份（上一节流程），回滚后验证核心流程（下单、支付）。
- **回滚不丢订单**：数据在卷里独立于镜像，回滚期间产生的订单都在。真正丢数据的只有恢复旧备份这一种操作，所以恢复前务必再备份一次当前库。

更新发布的标准动作：备份 → `git pull` → `docker compose up -d --build` → curl 验证 → 看日志。构建失败时旧容器还在运行（`up --build` 先构建成功才替换容器），服务不中断。

## 运行验证

完整演练一遍部署、备份、回滚：

```bash
# 1. 构建并启动
cp shop.env.example shop.env   # 改好密码和密钥
docker compose up -d --build
curl -s -o /dev/null -w "home: %{http_code}\n" http://127.0.0.1/
# 预期：home: 200

# 2. 下一单确认数据写入（走第 5 章流程），然后备份
docker compose down
VOL=$(docker volume ls -q --filter name=shop-data)
docker run --rm -v "$VOL":/data -v "$PWD":/backup alpine \
  cp /data/shop.db /backup/shop-backup-test.db
ls -lh shop-backup-test.db
# 预期：备份文件存在且非空

# 3. 打版本标签后重建，模拟一次发布
docker tag shop:latest shop:v1
docker compose up -d --build
curl -s -o /dev/null -w "after rebuild: %{http_code}\n" http://127.0.0.1/
# 预期：200，之前的订单还在（数据卷未动）

# 4. 回滚到 v1
docker compose down
docker tag shop:v1 shop:latest
docker compose up -d
curl -s -o /dev/null -w "after rollback: %{http_code}\n" http://127.0.0.1/
# 预期：200

# 5. 进程以非 root 运行
docker compose top shop
# 预期：UID 列为 10001（scratch 镜像里没有 shell 和 id 命令，用宿主机侧的 top 看）
```

再确认优雅关闭：`docker compose stop` 时日志里没有报错，容器在 10 秒内退出（`Shutdown` 的收尾窗口）；重启后待支付订单的超时取消协程照常工作（第 5 章）。

## 用到的示例知识点

- [信号](/signals)：SIGTERM 触发优雅关闭，与容器停止流程配合
- [上下文](/context)：`Shutdown` 的超时 context 与信号 context
- [执行进程](/execing-processes)：理解容器内进程与信号传递
- [退出](/exit)：启动失败时 `os.Exit(1)` 让编排层感知异常
- [写文件](/writing-files)：数据库文件与备份拷贝
- [文件路径](/file-paths)：`SHOP_DB` 路径与数据卷挂载点
- [日志](/logging)：容器日志经 stdout 收集，`slog` 文本格式
- [时间](/time)：时区对订单时间与到期日的影响

## 小结

- 多阶段构建产出 scratch 镜像：只有静态二进制和数据目录，非 root 运行
- 预建 `/data` 并改属主，命名卷才能被非 root 进程写入
- Compose 映射 80 端口、挂数据卷、自动重启；env 三件套：管理员、支付密钥、时区
- 备份先停服务再拷 `shop.db`（WAL 合并后单文件即完整），或用 `.backup` 在线快照
- 回滚只换镜像不动数据卷；恢复备份前先备份当前库
