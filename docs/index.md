---
layout: home

hero:
  name: Go 学习之路
  text: 从示例到真实项目
  tagline: 85 个带注释的示例、Web 开发实战、一个能真实卖货的商城、五篇经典译文
  actions:
    - theme: brand
      text: 开始学习
      link: /hello-world
    - theme: alt
      text: Web 实战
      link: /web/environment
    - theme: alt
      text: 商城实战
      link: /shop/01-skeleton

features:
  - title: 带注释的示例
    details: 85 个可运行的 Go 程序，代码旁配逐段中文讲解，读代码即是学语言。
  - title: Web 开发实战
    details: net/http、路由、模板、中间件、数据库与部署，用标准库写出生产级 Web 服务。
  - title: 真实项目
    details: 从零写一个能卖货的商城：会话、库存、订单状态机、支付回调、部署，全部实跑验证。
  - title: 经典译文
    details: Paul Graham、Rob Pike、Ken Thompson 等五篇经典文章的全文翻译，学完技术读思想。
---

## 学习路径

四个阶段，从语言到项目再到思想：

### 第一阶段：示例学语言

85 个示例按学习顺序分为八类：

1. **[基础语法](/hello-world)**（17 个）：变量、循环、数组、切片、Map、函数、闭包、指针
2. **[类型、接口与错误](/strings-and-runes)**（10 个）：结构体、方法、接口、泛型、迭代器、错误处理
3. **[并发编程](/goroutines)**（18 个）：协程、通道、Select、Worker Pool、互斥锁
4. **[排序与异常恢复](/sorting)**（5 个）：排序、Panic、Defer、Recover
5. **[字符串与数据格式](/string-functions)**（6 个）：字符串函数、模板、正则、JSON、XML
6. **[时间、数值与编码](/time)**（8 个）：时间处理、随机数、URL 解析、哈希与 Base64
7. **[文件、测试与命令行](/reading-files)**（13 个）：文件读写、Embed、测试、命令行参数、日志
8. **[网络与进程](/http-clients)**（8 个）：HTTP、TCP、Context、进程管理、信号

### 第二阶段：[Web 开发实战](/web/environment)

15 章：环境准备、项目布局、测试与模糊测试、net/http、Go 1.22 路由、模板、Wiki 实战、中间件、database/sql、PostgreSQL、slog、安全、Effective Go、部署、Todo 综合实战。

### 第三阶段：[实战项目：从零写一个商城](/shop/01-skeleton)

11 章：项目骨架、用户与会话、商品与库存、购物车与优惠券、订单状态机、支付回调、发货与评价、管理后台、限流与安全、部署、迁移到 PostgreSQL。代码全部来自一个真实运行的商城。

### 第四阶段：[经典译文](/reading/hundred-year-language)

五篇全文翻译：[百年后的编程语言](/reading/hundred-year-language)（Paul Graham）、[少即是指数级的多](/reading/less-is-exponentially-more)（Rob Pike）、[SQLite 是如何测试的](/reading/how-sqlite-is-tested)（D. Richard Hipp）、[我们的软件依赖问题](/reading/our-software-dependency-problem)（Russ Cox）、[对信任的信任的反思](/reading/trusting-trust)（Ken Thompson）。

## 关于本站

示例部分基于 [Go by Example](https://gobyexample.com/)（Mark McGrath）及其社区中文翻译 [gobyexample-cn](https://github.com/gobyexample-cn/gobyexample)，采用 [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/) 许可；其中 4 个示例（枚举、迭代器遍历、自定义错误、TCP 服务端）由本站据英文原站补译。Web 实战与商城实战为本站原创内容；经典译文版权归原作者所有，译文仅供非商业阅读。
