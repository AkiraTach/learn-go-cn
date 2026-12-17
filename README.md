# Go by Example 中文版（VitePress 版）

[Go by Example](https://gobyexample.com/) 社区中文翻译 [gobyexample-cn/gobyexample](https://github.com/gobyexample-cn/gobyexample) 的 VitePress 重排版，部署在 GitHub Pages：

**https://akiratach.github.io/gobyexample-cn-vitepress/**

## 内容来源与许可

- 原作：[Go by Example](https://gobyexample.com/)，作者 Mark McGrath
- 中文翻译：[gobyexample-cn](https://github.com/gobyexample-cn/gobyexample)
- 许可：[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)（见 [LICENSE](./LICENSE)）

本站以排版转换为主（上游 Go 生成器 → VitePress），示例内容与翻译归原作者与翻译者所有。中文上游暂缺的 4 个示例（枚举、迭代器遍历、自定义错误、TCP 服务端）由本站按英文原站译出，同样遵循 CC BY-NC-SA 3.0。

## 本地运行

```sh
npm ci
npm run docs:dev     # 本地开发
npm run docs:build   # 构建静态站
```

## 重新生成文档

`docs/*.md` 与 `docs/.vitepress/sidebar.json` 由 `scripts/convert.mjs` 从 `source/` 下的上游源码生成：

```sh
npm run convert
```

转换规则与上游 `tools/generate.go` 的 `parseSegs` 一致：`.go` / `.sh` 文件中 `//`、`#` 注释行是讲解文字，其余行是代码块，空行分隔段落。
