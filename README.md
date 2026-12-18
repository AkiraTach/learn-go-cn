# Go 学习之路（learn-go-cn）

从带注释的示例到 Web 实战，一条完整的 Go 学习路径。部署在 GitHub Pages：

**https://akiratach.github.io/learn-go-cn/**

## 内容结构

| 板块 | 内容 | 来源 |
| --- | --- | --- |
| 示例（85 个） | 带注释的 Go 示例程序，八类分组 | [Go by Example](https://gobyexample.com/)（Mark McGrath）社区中文翻译 [gobyexample-cn](https://github.com/gobyexample-cn/gobyexample) 的 VitePress 重排版；中文上游暂缺的 4 个示例由本站按英文原站补译 |
| Web 实战（15 章） | net/http、路由、模板、中间件、数据库、PostgreSQL、部署 | 本站原创（源自作者的 Go Web 教程，2026-12-18 吸收合并） |

## 许可

- 示例部分：[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)（见 [LICENSE](./LICENSE)）
- Web 实战：本站原创

## 本地运行

```sh
npm ci
npm run docs:dev     # 本地开发
npm run docs:build   # 构建静态站
```

## 重新生成文档

两个板块的文档由转换脚本从快照源码生成：

```sh
npm run convert                    # 示例：source/ -> docs/*.md
node scripts/convert-web.mjs       # Web 实战：source-web/ -> docs/web/
```

示例转换规则与上游 `tools/generate.go` 的 `parseSegs` 一致：`.go` / `.sh` 文件中 `//`、`#` 注释行是讲解文字，其余行是代码块，空行分隔段落。
