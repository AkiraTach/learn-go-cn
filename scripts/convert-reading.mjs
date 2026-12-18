// Convert the vendored classic-essay translations (source-reading/*.txt,
// snapshotted from AkiraTach/go-blog translations on 2026-12-18) into
// Markdown pages under docs/reading/.
//
// Usage: node scripts/convert-reading.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'source-reading')
const outDir = join(root, 'docs', 'reading')

const essays = [
  {
    file: 'hundred-year-language.txt',
    slug: 'hundred-year-language',
    title: '百年后的编程语言',
    author: 'Paul Graham',
    original: 'The Hundred-Year Language (2003)',
    url: 'http://www.paulgraham.com/hundred.html',
    note: '站在一百年后回望：哪些语言特性会留下来，哪些只是时代的脚手架。',
  },
  {
    file: 'less-is-exponentially-more.txt',
    slug: 'less-is-exponentially-more',
    title: '少即是指数级的多',
    author: 'Rob Pike',
    original: 'Less is Exponentially More (2012)',
    url: 'https://commandcenter.blogspot.com/2012/06/less-is-exponentially-more.html',
    note: 'Go 的设计者亲述：为什么 Go 故意做得「少」，以及少如何变成多。',
  },
  {
    file: 'how-sqlite-is-tested.txt',
    slug: 'how-sqlite-is-tested',
    title: 'SQLite 是如何测试的',
    author: 'D. Richard Hipp',
    original: 'How SQLite Is Tested',
    url: 'https://www.sqlite.org/testing.html',
    note: 'SQLite 的测试代码比库本身多两个数量级——这篇讲它如何做到 100% 分支覆盖。',
  },
  {
    file: 'our-software-dependency-problem.txt',
    slug: 'our-software-dependency-problem',
    title: '我们的软件依赖问题',
    author: 'Russ Cox',
    original: 'Our Software Dependency Problem (2019)',
    url: 'https://research.swtch.com/deps',
    note: '依赖是现代软件的隐形地基，也是最脆弱的部分——Go 模块系统的设计者谈依赖治理。',
  },
  {
    file: 'trusting-trust.txt',
    slug: 'trusting-trust',
    title: '对信任的信任的反思',
    author: 'Ken Thompson',
    original: 'Reflections on Trusting Trust (1984, Turing Award lecture)',
    url: 'https://www.cs.cmu.edu/~rdriley/487/papers/Thompson_1984_ReflectionsonTrustingTrust.pdf',
    note: '图灵奖演讲：你能在多大程度上相信一段程序没有后门？供应链安全的奠基之作。',
  },
]

function escapeProse(text) {
  return text
    .replace(/</g, '&lt;')
    .replace(/(\{\{[^}]*\}\})/g, '<code v-pre>$1</code>')
}

function looksLikeCodeLine(line) {
  const t = line.trim()
  if (!t) return false
  if (/[{};=<>[\]\\]/.test(t) && !/[。！？；]/.test(t)) return true
  if (/^\s{2,}\S/.test(line)) return true
  const ascii = [...t].filter((c) => c.charCodeAt(0) < 128).length
  return ascii / t.length > 0.85 && t.length > 3 && /[(){};=<>]/.test(t)
}

function isHeading(block) {
  if (block.length !== 1) return false
  const t = block[0].trim()
  if (t.length === 0 || t.length > 30) return false
  if (/[。！？：；、，]$/.test(t)) return false
  if (/[{};=<>[\]\\]/.test(t)) return false
  if (/^["“'‘]/.test(t)) return false
  return true
}

function convert(essay) {
  const raw = readFileSync(join(srcDir, essay.file), 'utf8')
  const blocks = raw
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.split('\n').filter((l) => l.trim() !== '' || b.includes('\n')))
    .map((b) => b.map((l) => l.replace(/\s+$/, '')))
    .filter((b) => b.some((l) => l.trim() !== ''))

  const out = []
  out.push('---')
  out.push(`title: ${JSON.stringify(essay.title)}`)
  out.push(`description: ${JSON.stringify(essay.note)}`)
  out.push('---')
  out.push('')
  out.push(`# ${essay.title}`)
  out.push('')
  out.push(`> ${essay.note}`)
  out.push('')
  out.push(
    `**作者**：${essay.author} · **原文**：[${essay.original}](${essay.url}) · **译者**：Akira`,
  )
  out.push('')
  out.push(
    '::: warning 版权说明',
  )
  out.push(
    '本文为译文，原文版权归原作者所有；译文仅供非商业阅读，不属于本站示例内容的 CC BY-NC-SA 授权范围。',
  )
  out.push(':::')
  out.push('')

  let firstBlock = true
  for (const block of blocks) {
    const joined = block.join('').trim()
    // Skip the title line (first block) and author/date bylines near the top.
    if (firstBlock) {
      firstBlock = false
      if (joined === essay.title) continue
    }
    const codeLines = block.filter(looksLikeCodeLine).length
    if (codeLines > 0 && codeLines >= Math.ceil(block.length / 2)) {
      out.push('```text')
      out.push(...block.map((l) => l.trim()))
      out.push('```')
      out.push('')
    } else if (isHeading(block)) {
      out.push(`## ${block[0].trim()}`)
      out.push('')
    } else {
      out.push(escapeProse(block.map((l) => l.trim()).join('')))
      out.push('')
    }
  }
  return out.join('\n')
}

mkdirSync(outDir, { recursive: true })
const sidebar = []
for (const essay of essays) {
  writeFileSync(join(outDir, `${essay.slug}.md`), convert(essay))
  sidebar.push({ text: essay.title, link: `/reading/${essay.slug}` })
  console.log(`converted ${essay.file} -> reading/${essay.slug}.md`)
}
writeFileSync(
  join(root, 'docs', '.vitepress', 'sidebar-reading.json'),
  JSON.stringify(sidebar, null, 2) + '\n',
)
console.log(`reading sidebar: ${sidebar.length} essays`)
