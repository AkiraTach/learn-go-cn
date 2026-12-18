// Convert gobyexample-cn source examples into VitePress markdown pages.
//
// Source format (same as upstream Go by Example):
//   source/examples.txt          ordered list, "English Title->中文标题"
//   source/examples/<slug>/<slug>.go   Go source; // comments are the docs
//   source/examples/<slug>/<slug>.sh   shell session; # comments are docs
//
// Segment parsing replicates tools/generate.go parseSegs from upstream:
// a line matching ^(\s*(//|#)\s|\s*//$) is docs, anything else is code
// (with one widening for CJK comment starts; see docsPat below);
// blank lines reset the current run, and a new segment starts when the
// kind switches after the current segment already holds that kind.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'source')
const docsDir = join(root, 'docs')

// Upstream requires whitespace after //; Chinese comments may start
// directly with a CJK or full-width character (e.g. "//（…"), which
// upstream would misread as code. Accept those as docs too; directives
// like //go:embed stay code because 'g' is neither.
const docsPat = /^(\s*(\/\/|#)(?=[\s\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef])|\s*\/\/$)/

function parseSegs(text) {
  const segs = []
  let lastSeen = ''
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (line === '') {
      lastSeen = ''
      continue
    }
    const matchDocs = docsPat.test(line)
    const last = segs[segs.length - 1]
    const newDocs = lastSeen === '' || (lastSeen !== 'docs' && last && last.docs !== '')
    const newCode = lastSeen === '' || (lastSeen !== 'code' && last && last.code !== '')
    if (matchDocs) {
      const trimmed = line.replace(docsPat, '').replace(/^\s/, '')
      if (newDocs || !last) segs.push({ docs: trimmed, code: '' })
      else last.docs += '\n' + trimmed
      lastSeen = 'docs'
    } else {
      if (newCode || !last) segs.push({ docs: '', code: line })
      else last.code = last.code === '' ? line : last.code + '\n' + line
      lastSeen = 'code'
    }
  }
  return segs
}

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const CJK_END = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff，。、；：！？）」』】]$/

// Join hard-wrapped doc lines into paragraphs: no space between CJK chars.
function joinDocLines(text) {
  const paragraphs = []
  let current = ''
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      if (current !== '') paragraphs.push(current)
      current = ''
      continue
    }
    if (current === '') current = line
    else if (CJK_END.test(current) || CJK.test(line[0])) current += line
    else current += ' ' + line
  }
  if (current !== '') paragraphs.push(current)
  return paragraphs.join('\n\n')
}

// Keep Vue's template compiler happy with doc prose:
// - raw < outside inline code spans becomes &lt;
// - {{ }} in plain prose becomes numeric entities (markdown-it passes them through)
// - {{ }} inside an inline code span becomes <code v-pre>…</code>, because
//   entities inside <code> would be double-escaped and VitePress only
//   protects fenced blocks from mustache parsing.
function escapeAngles(text) {
  return text
    .split(/(`[^`]*`)/g)
    .map((part, i) => {
      if (i % 2 === 1) {
        const inner = part.slice(1, -1)
        if (inner.includes('{{') || inner.includes('}}')) {
          const safe = inner
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
          return `<code v-pre>${safe}</code>`
        }
        return part
      }
      return part
        .replace(/</g, '&lt;')
        .replace(/\{\{/g, '&#123;&#123;')
        .replace(/\}\}/g, '&#125;&#125;')
    })
    .join('')
}

// Upstream prose was written for a two-column layout (docs left, code
// right); in this single-column layout "右边" references point nowhere.
// Rewrite those, plus one duplicated-character typo in the translation,
// at conversion time so regeneration keeps the fixes.
const PROSE_FIXES = [
  ['，右边是完整的程序代码', '，下面是完整的程序代码'],
  ['可以简写为右边这样', '可以简写为下面这样'],
  ['右边的操作可以得到', '下面的操作可以得到'],
  ['通过右边的语法', '通过下面的语法'],
  ['先将将代码放到', '先将代码放到'],
]

function renderSegs(segs, lang, slugs) {
  const out = []
  for (const seg of segs) {
    if (seg.docs.trim() !== '') {
      let docs = joinDocLines(seg.docs)
      for (const [from, to] of PROSE_FIXES) docs = docs.split(from).join(to)
      docs = docs.replace(/\]\(([a-z0-9-]+)\)/g, (m, slug) =>
        slugs.has(slug) ? `](/${slug})` : m,
      )
      out.push(escapeAngles(docs))
    }
    if (seg.code.trim() !== '') {
      out.push('```' + lang + '\n' + seg.code.replace(/\s+$/, '') + '\n```')
    }
  }
  return out.join('\n\n')
}

// Same slug rule as upstream generate.go: lower, space and / become -,
// apostrophes are dropped, repeated dashes collapse.
function slugify(en) {
  return en
    .toLowerCase()
    .replace(/ /g, '-')
    .replace(/\//g, '-')
    .replace(/'/g, '')
    .replace(/-+/g, '-')
}

const entries = readFileSync(join(srcDir, 'examples.txt'), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l !== '')
  .map((l) => {
    const [en, zh] = l.split('->').map((s) => s.trim())
    return { en, title: zh || en, slug: slugify(en) }
  })

const slugs = new Set(entries.map((e) => e.slug))
const errors = []
mkdirSync(docsDir, { recursive: true })

// Cross-links from example pages into the Web, shop and reading tracks.
const advancedLinks = {
  'http-servers': [
    { text: 'Web 实战：net/http 第一个 Web 服务', href: '/web/net-http', note: '处理函数、JSON 响应与生产级超时' },
    { text: 'Web 实战：Go 1.22 路由增强', href: '/web/routing', note: '方法路由与路径参数' },
    { text: '商城实战：项目骨架', href: '/shop/01-skeleton', note: '真实商城的服务装配' },
  ],
  'http-clients': [
    { text: 'Web 实战：net/http 第一个 Web 服务', href: '/web/net-http', note: '请求与响应的完整图景' },
  ],
  'tcp-server': [
    { text: 'Web 实战：net/http 第一个 Web 服务', href: '/web/net-http', note: 'HTTP 层如何架在 TCP 之上' },
  ],
  'text-templates': [
    { text: 'Web 实战：html/template 模板', href: '/web/templates', note: '自动转义与页面渲染' },
    { text: '商城实战：项目骨架', href: '/shop/01-skeleton', note: 'embed 打包模板的真实用法' },
  ],
  'testing-and-benchmarking': [
    { text: 'Web 实战：测试与模糊测试', href: '/web/testing-fuzzing', note: '模糊测试与处理函数测试' },
    { text: '经典译文：SQLite 是如何测试的', href: '/reading/how-sqlite-is-tested', note: '100% 分支覆盖的工程实践' },
  ],
  'embed-directive': [
    { text: '商城实战：项目骨架', href: '/shop/01-skeleton', note: '模板、静态文件与建表 SQL 全部 embed 进单二进制' },
    { text: 'Web 实战：项目结构与模块布局', href: '/web/project-layout', note: 'embed 在项目布局中的位置' },
  ],
  'context': [
    { text: 'Web 实战：中间件、表单与静态文件', href: '/web/middleware', note: '用 Context 在中间件间传递请求数据' },
    { text: '商城实战：用户与会话', href: '/shop/02-users-sessions', note: '会话中间件的真实实现' },
  ],
  'sha256-hashes': [
    { text: '商城实战：支付回调', href: '/shop/06-payment', note: 'HMAC-SHA256 验签的完整流程' },
    { text: 'Web 实战：安全最佳实践', href: '/web/security', note: '哈希在 Web 安全中的位置' },
  ],
  'mutexes': [
    { text: '商城实战：商品与库存', href: '/shop/03-catalog-inventory', note: '原子扣减与数据库行锁的取舍' },
    { text: 'Web 实战：PostgreSQL 实战', href: '/web/postgresql', note: '条件更新防超卖' },
  ],
  'atomic-counters': [
    { text: '商城实战：商品与库存', href: '/shop/03-catalog-inventory', note: '把原子操作落到数据库条件更新' },
  ],
  'timers': [
    { text: '商城实战：下单与订单状态机', href: '/shop/05-orders', note: '30 分钟未支付自动取消的定时任务' },
  ],
  'goroutines': [
    { text: '商城实战：下单与订单状态机', href: '/shop/05-orders', note: '后台超时取消协程' },
  ],
  'logging': [
    { text: 'Web 实战：结构化日志 slog', href: '/web/slog', note: '生产级结构化日志' },
    { text: '商城实战：管理后台与审计日志', href: '/shop/08-admin-audit', note: '审计日志的真实设计' },
  ],
  'signals': [
    { text: 'Web 实战：构建、部署与优雅关闭', href: '/web/deployment', note: '信号处理与优雅关闭的完整方案' },
    { text: '商城实战：部署', href: '/shop/10-deployment', note: '单二进制的部署与回滚' },
  ],
  'errors': [
    { text: 'Web 实战：database/sql', href: '/web/database-sql', note: '数据库错误的传播与处理' },
    { text: '商城实战：支付回调', href: '/shop/06-payment', note: '幂等处理中的错误分类' },
  ],
  'json': [
    { text: 'Web 实战：net/http 第一个 Web 服务', href: '/web/net-http', note: 'JSON 响应的完整处理' },
    { text: 'Web 实战：PostgreSQL 实战', href: '/web/postgresql', note: 'jsonb 类型的查询与索引' },
  ],
  'exit': [
    { text: 'Web 实战：构建、部署与优雅关闭', href: '/web/deployment', note: '进程退出的正确姿势' },
  ],
}

for (const entry of entries) {
  const dir = join(srcDir, 'examples', entry.slug)
  let files
  try {
    files = readdirSync(dir)
      .filter((f) => statSync(join(dir, f)).isFile())
      .sort()
  } catch {
    errors.push(`missing dir ${dir}`)
    continue
  }
  const goFiles = files.filter((f) => f.endsWith('.go'))
  const shFiles = files.filter((f) => f.endsWith('.sh'))
  if (goFiles.length === 0) {
    errors.push(`no .go file in ${dir}`)
    continue
  }
  let page = `# ${entry.title}\n`
  for (const f of goFiles) {
    page += '\n' + renderSegs(parseSegs(readFileSync(join(dir, f), 'utf8')), 'go', slugs) + '\n'
  }
  if (shFiles.length > 0) {
    page += '\n## 运行\n'
    for (const f of shFiles) {
      page += '\n' + renderSegs(parseSegs(readFileSync(join(dir, f), 'utf8')), 'sh', slugs) + '\n'
    }
  }
  const advanced = advancedLinks[entry.slug]
  if (advanced) {
    page += '\n## 进阶\n'
    for (const link of advanced) {
      page += `\n- [${link.text}](${link.href})：${link.note}`
    }
    page += '\n'
  }
  writeFileSync(join(docsDir, entry.slug + '.md'), page)
}

// Sidebar categories follow the upstream learning order; each category starts
// at the slug named here and runs until the next category starts.
const categories = [
  { text: '基础语法', from: 'hello-world' },
  { text: '类型、接口与错误', from: 'strings-and-runes' },
  { text: '并发编程', from: 'goroutines' },
  { text: '排序与异常恢复', from: 'sorting' },
  { text: '字符串与数据格式', from: 'string-functions' },
  { text: '时间、数值与编码', from: 'time' },
  { text: '文件、测试与命令行', from: 'reading-files' },
  { text: '网络与进程', from: 'http-clients' },
]

const sidebar = []
let currentGroup = null
for (const entry of entries) {
  const cat = categories.find((c) => c.from === entry.slug)
  if (cat) {
    currentGroup = { text: cat.text, items: [] }
    sidebar.push(currentGroup)
  }
  if (!currentGroup) {
    errors.push(`example ${entry.slug} appears before the first category`)
    continue
  }
  currentGroup.items.push({ text: entry.title, link: '/' + entry.slug })
}
for (const cat of categories) {
  if (!sidebar.some((g) => g.text === cat.text)) {
    errors.push(`category start slug not found: ${cat.from}`)
  }
}
writeFileSync(
  join(docsDir, '.vitepress', 'sidebar.json'),
  JSON.stringify(sidebar, null, 2) + '\n',
)

console.log(`converted ${entries.length} examples`)
if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}
