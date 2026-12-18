import { defineConfig } from 'vitepress'
import sidebar from './sidebar.json'
import sidebarWeb from './sidebar-web.json'

export default defineConfig({
  lang: 'zh-CN',
  title: 'Go 学习之路',
  description: '从带注释的示例到 Web 实战，一条完整的 Go 学习路径',
  base: '/learn-go-cn/',

  sitemap: {
    hostname: 'https://akiratach.github.io/learn-go-cn/',
  },

  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      { text: '示例', link: '/hello-world' },
      { text: 'Web 实战', link: '/web/environment' },
    ],

    sidebar: {
      '/web/': [{ text: 'Web 开发实战', items: sidebarWeb }],
      '/': sidebar,
    },

    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索', buttonAriaLabel: '搜索' },
          modal: {
            noResultsText: '没有找到相关结果',
            resetButtonTitle: '清除查询条件',
            footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' },
          },
        },
      },
    },

    outline: { label: '本页目录' },
    docFooter: { prev: '上一篇', next: '下一篇' },
    darkModeSwitchLabel: '外观',
    sidebarMenuLabel: '菜单',
    returnToTopLabel: '回到顶部',

    editLink: {
      pattern:
        'https://github.com/AkiraTach/learn-go-cn/edit/main/docs/:path',
      text: '在 GitHub 上编辑此页',
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/AkiraTach/learn-go-cn' },
    ],

    footer: {
      message:
        '示例部分基于 <a href="https://gobyexample.com/">Go by Example</a>（Mark McGrath）及 <a href="https://github.com/gobyexample-cn/gobyexample">gobyexample-cn</a> 中文翻译，采用 CC BY-NC-SA 3.0 许可；Web 实战为本站原创。',
      copyright: 'Go 学习之路 · 与 Go by Example 原作者无隶属关系。',
    },
  },
})
