import { defineConfig } from 'vitepress'
import sidebar from './sidebar.json'

export default defineConfig({
  lang: 'zh-CN',
  title: 'Go by Example 中文版',
  description: '通过带注释的示例程序学习 Go 语言',
  base: '/gobyexample-cn-vitepress/',

  sitemap: {
    hostname: 'https://akiratach.github.io/gobyexample-cn-vitepress/',
  },

  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      { text: '示例', link: '/hello-world' },
      { text: '英文原站', link: 'https://gobyexample.com/' },
    ],

    sidebar: [{ text: 'Go 示例', items: sidebar }],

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
        'https://github.com/AkiraTach/gobyexample-cn-vitepress/edit/main/docs/:path',
      text: '在 GitHub 上编辑此页',
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/AkiraTach/gobyexample-cn-vitepress' },
    ],

    footer: {
      message:
        '内容基于 <a href="https://gobyexample.com/">Go by Example</a>（Mark McGrath）及 <a href="https://github.com/gobyexample-cn/gobyexample">gobyexample-cn</a> 中文翻译，采用 CC BY-NC-SA 3.0 许可。',
      copyright: '本站为 VitePress 重排版，与原作者无隶属关系。',
    },
  },
})
