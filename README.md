# Go 学习之路（learn-go-cn）

从带注释的示例到真实项目，一条完整的 Go 学习路径。部署在 GitHub Pages：

**https://akiratach.github.io/learn-go-cn/**

## 内容结构

| 板块 | 内容 | 来源 |
| --- | --- | --- |
| 示例（85 个） | 带注释的 Go 示例程序，八类分组 | [Go by Example](https://gobyexample.com/)（Mark McGrath）社区中文翻译 [gobyexample-cn](https://github.com/gobyexample-cn/gobyexample) 的 VitePress 重排版；中文上游暂缺的 4 个示例由本站按英文原站补译 |
| Web 实战（15 章） | net/http、路由、模板、中间件、数据库、PostgreSQL、部署 | 本站原创（源自作者的 Go Web 教程，2026-12-18 吸收合并） |
| 商城实战（11 章） | 从零写一个能真实卖货的 B2C 商城 | 本站原创，代码来自作者的 go-shop 项目（2026-12-18 吸收合并） |
| 经典译文（5 篇） | Paul Graham、Rob Pike、D. Richard Hipp、Russ Cox、Ken Thompson | 全文翻译，版权归原作者所有 |

## 许可

- 示例部分：[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)（见 [LICENSE](./LICENSE)）
- Web 实战、商城实战：本站原创
- 经典译文：原文版权归原作者所有，译文仅供非商业阅读

## 本地运行

```sh
npm ci
npm run docs:dev     # 本地开发
npm run docs:build   # 构建静态站
```

## 重新生成文档

三个板块的文档由转换脚本从快照源码生成：

```sh
npm run convert                    # 示例：source/ -> docs/*.md
node scripts/convert-web.mjs       # Web 实战：source-web/ -> docs/web/
node scripts/convert-reading.mjs   # 经典译文：source-reading/ -> docs/reading/
```

示例转换规则与上游 `tools/generate.go` 的 `parseSegs` 一致：`.go` / `.sh` 文件中 `//`、`#` 注释行是讲解文字，其余行是代码块，空行分隔段落。商城实战章节为手写文档（docs/shop/），代码摘录逐字来自 go-shop 仓库并经脚本核对。
