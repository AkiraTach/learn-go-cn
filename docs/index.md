---
layout: home

hero:
  name: Go by Example
  text: 中文版
  tagline: 通过带注释的示例程序学习 Go 语言
  actions:
    - theme: brand
      text: 开始学习
      link: /hello-world
    - theme: alt
      text: 英文原站
      link: https://gobyexample.com/

features:
  - title: 带注释的示例
    details: 每个主题都是一个可运行的 Go 程序，代码旁配有逐段中文讲解，读代码即是学语言。
  - title: 循序渐进
    details: 从 Hello World 到协程、通道、上下文与进程管理，共 85 个示例，按主题顺序排列。
  - title: 附带运行结果
    details: 每个示例都附有终端运行命令与实际输出，方便对照验证。
---

[Go by Example](https://gobyexample.com/) 是 Mark McGrath 创建的 Go 语言入门教程，通过一系列带注释的示例程序介绍 Go 的核心概念。本站是其社区中文翻译 [gobyexample-cn](https://github.com/gobyexample-cn/gobyexample) 的 VitePress 重排版，内容采用 [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/) 许可。

从 [Hello World](/hello-world) 开始，按侧边栏顺序逐个阅读即可。

## 学习路径

85 个示例按学习顺序分为八类：

1. **[基础语法](/hello-world)**（17 个）：变量、循环、数组、切片、Map、函数、闭包、指针
2. **[类型、接口与错误](/strings-and-runes)**（10 个）：结构体、方法、接口、泛型、迭代器、错误处理
3. **[并发编程](/goroutines)**（18 个）：协程、通道、Select、Worker Pool、互斥锁
4. **[排序与异常恢复](/sorting)**（5 个）：排序、Panic、Defer、Recover
5. **[字符串与数据格式](/string-functions)**（6 个）：字符串函数、模板、正则、JSON、XML
6. **[时间、数值与编码](/time)**（8 个）：时间处理、随机数、URL 解析、哈希与 Base64
7. **[文件、测试与命令行](/reading-files)**（13 个）：文件读写、Embed、测试、命令行参数、日志
8. **[网络与进程](/http-clients)**（8 个）：HTTP、TCP、Context、进程管理、信号
