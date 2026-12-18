---
layout: home

hero:
  name: Go 学习之路
  text: 从示例到 Web 实战
  tagline: 85 个带注释的示例，加 15 章 Web 开发实战
  actions:
    - theme: brand
      text: 开始学习
      link: /hello-world
    - theme: alt
      text: Web 实战
      link: /web/environment

features:
  - title: 带注释的示例
    details: 85 个可运行的 Go 程序，代码旁配逐段中文讲解，读代码即是学语言。
  - title: Web 开发实战
    details: net/http、路由、模板、中间件、数据库与部署，用标准库写出生产级 Web 服务。
  - title: 学以致用
    details: 示例页配「进阶」链接，学完一个知识点就能跳到 Web 实战里看它在真实服务中的用法。
---

## 学习路径

两个阶段，先学语言，再写服务：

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


## 关于本站

示例部分基于 [Go by Example](https://gobyexample.com/)（Mark McGrath）及其社区中文翻译 [gobyexample-cn](https://github.com/gobyexample-cn/gobyexample)，采用 [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/) 许可；其中 4 个示例（枚举、迭代器遍历、自定义错误、TCP 服务端）由本站据英文原站补译。Web 实战与商城实战为本站原创内容；经典译文版权归原作者所有，译文仅供非商业阅读。
