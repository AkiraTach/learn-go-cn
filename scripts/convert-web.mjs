// Convert the vendored Go Web tutorial chapters (source-web/chapters/*.ts,
// snapshotted from AkiraTach/go-web-development-guide on 2026-12-18) into
// Markdown pages under docs/web/.
//
// Usage: node scripts/convert-web.mjs
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const chaptersDir = join(root, 'source-web', 'chapters')
const outDir = join(root, 'docs', 'web')
const tmpDir = join(root, 'source-web', '.tmp')

// Chapters absorbed into the Web track, with their page slugs and the
// Go by Example pages each chapter builds on.
const plan = [
  { id: 'ch01', slug: 'environment', examples: [] },
  { id: 'ch07', slug: 'project-layout', examples: ['embed-directive'] },
  { id: 'ch08', slug: 'testing-fuzzing', examples: ['testing-and-benchmarking'] },
  { id: 'ch09', slug: 'net-http', examples: ['http-servers', 'http-clients', 'json'] },
  { id: 'ch10', slug: 'routing', examples: ['http-servers'] },
  { id: 'ch11', slug: 'templates', examples: ['text-templates'] },
  { id: 'ch12', slug: 'wiki-app', examples: ['http-servers', 'reading-files', 'writing-files'] },
  { id: 'ch13', slug: 'middleware', examples: ['http-servers', 'context'] },
  { id: 'ch14', slug: 'database-sql', examples: ['errors'] },
  { id: 'ch15', slug: 'slog', examples: ['logging'] },
  { id: 'ch16', slug: 'security', examples: ['sha256-hashes', 'base64-encoding'] },
  { id: 'ch17', slug: 'effective-go', examples: [] },
  { id: 'ch18', slug: 'deployment', examples: ['signals', 'exit', 'execing-processes'] },
  { id: 'ch19', slug: 'todo-app', examples: ['http-servers', 'json'] },
]

// Example slug -> display title, from the generated example sidebar.
const sidebar = JSON.parse(
  readFileSync(join(root, 'docs', '.vitepress', 'sidebar.json'), 'utf8'),
)
const exampleTitles = new Map()
for (const group of sidebar) {
  for (const item of group.items) {
    exampleTitles.set(item.link.replace(/^\//, ''), item.text)
  }
}

function escapeProse(text) {
  // Prose may contain raw < or {{ }} that Vue would try to compile.
  // Inline-code spans containing {{ }} become <code v-pre> elements;
  // any remaining bare {{ }} gets the same treatment.
  // Wrap bare localhost URLs in code spans (outside existing spans) so
  // VitePress does not treat them as dead links.
  text = text
    .split(/(`[^`]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/http:\/\/localhost(:\d+)?(\/\S*)?/g, '`$&`'),
    )
    .join('')
  return text
    .replace(/</g, '&lt;')
    .replace(/`([^`]*\{\{[^`]*\}\}[^`]*)`/g, '<code v-pre>$1</code>')
    .replace(/(?<!<code v-pre>)(\{\{[^}]*\}\})/g, '<code v-pre>$1</code>')
}

function blockToMd(block) {
  switch (block.type) {
    case 'h2':
      return `## ${block.text}`
    case 'h3':
      return `### ${block.text}`
    case 'p':
      return escapeProse(block.text)
    case 'ul':
      return block.items.map((i) => `- ${escapeProse(i)}`).join('\n')
    case 'ol':
      return block.items.map((i, n) => `${n + 1}. ${escapeProse(i)}`).join('\n')
    case 'tip':
    case 'note':
      return `::: tip ${block.title ?? '提示'}\n${escapeProse(block.text)}\n:::`
    case 'warn':
      return `::: warning ${block.title ?? '注意'}\n${escapeProse(block.text)}\n:::`
    case 'code': {
      const title = block.file ? ` [${block.file}]` : ''
      return `\`\`\`${block.lang}${title}\n${block.code}\n\`\`\``
    }
    case 'output':
      return `::: details ${block.title ?? '运行输出'}\n\n\`\`\`text\n${block.text}\n\`\`\`\n\n:::`
    case 'table': {
      const head = `| ${block.head.join(' | ')} |`
      const sep = `| ${block.head.map(() => '---').join(' | ')} |`
      const rows = block.rows.map(
        (r) => `| ${r.map((c) => escapeProse(c).replace(/\|/g, '\\|')).join(' | ')} |`,
      )
      return [head, sep, ...rows].join('\n')
    }
    default:
      throw new Error(`unknown block type: ${block.type}`)
  }
}

function chapterToMd(chapter, entry) {
  const lines = []
  lines.push('---')
  lines.push(`title: ${JSON.stringify(chapter.title)}`)
  lines.push(`description: ${JSON.stringify(chapter.summary)}`)
  lines.push('---')
  lines.push('')
  lines.push(`# ${chapter.title}`)
  lines.push('')
  lines.push(
    `> ${chapter.summary}（${chapter.level} · 约 ${chapter.minutes} 分钟）`,
  )
  lines.push('')
  if (chapter.goals?.length) {
    lines.push('## 本章目标')
    lines.push('')
    for (const goal of chapter.goals) lines.push(`- ${escapeProse(goal)}`)
    lines.push('')
  }
  for (const block of chapter.body) {
    lines.push(blockToMd(block))
    lines.push('')
  }
  if (chapter.exercises?.length) {
    lines.push('## 练习')
    lines.push('')
    chapter.exercises.forEach((ex, i) => {
      lines.push(`${i + 1}. ${escapeProse(ex)}`)
    })
    lines.push('')
  }
  if (chapter.quiz?.length) {
    lines.push('## 小测验')
    lines.push('')
    chapter.quiz.forEach((q, i) => {
      lines.push(`**${i + 1}. ${escapeProse(q.q)}**`)
      lines.push('')
      q.options.forEach((opt, j) => {
        lines.push(`- ${String.fromCharCode(65 + j)}. ${escapeProse(opt)}`)
      })
      lines.push('')
      lines.push('::: details 查看答案')
      lines.push('')
      lines.push(
        `正确答案：**${String.fromCharCode(65 + q.answer)}**。${escapeProse(q.explain)}`,
      )
      lines.push('')
      lines.push(':::')
      lines.push('')
    })
  }
  if (entry.examples.length) {
    lines.push('## 对应示例')
    lines.push('')
    lines.push('本章用到的 Go by Example 示例：')
    lines.push('')
    for (const slug of entry.examples) {
      const title = exampleTitles.get(slug)
      if (!title) throw new Error(`unknown example slug: ${slug}`)
      lines.push(`- [${title}](/${slug})`)
    }
    lines.push('')
  }
  if (chapter.refs?.length) {
    lines.push('## 参考资料')
    lines.push('')
    for (const ref of chapter.refs) {
      lines.push(`- [${ref.title}](${ref.url})`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

rmSync(tmpDir, { recursive: true, force: true })
mkdirSync(tmpDir, { recursive: true })
mkdirSync(outDir, { recursive: true })

const webSidebar = []
for (const entry of plan) {
  const ts = readFileSync(join(chaptersDir, `${entry.id}.ts`), 'utf8')
  // Strip the type-only import and annotation so Node can import the data.
  const js = ts
    .replace(/^import type.*$/m, '')
    .replace(new RegExp(`export const ${entry.id}: Chapter =`), `export const ${entry.id} =`)
  const tmpFile = join(tmpDir, `${entry.id}.mjs`)
  writeFileSync(tmpFile, js)
  const mod = await import(pathToFileURL(tmpFile).href)
  const chapter = mod[entry.id]
  if (!chapter) throw new Error(`chapter ${entry.id} failed to load`)
  writeFileSync(join(outDir, `${entry.slug}.md`), chapterToMd(chapter, entry))
  webSidebar.push({ text: chapter.title, link: `/web/${entry.slug}` })
  console.log(`converted ${entry.id} -> web/${entry.slug}.md`)
}

// The PostgreSQL chapter is hand-written (docs/web/postgresql.md); it sits
// right after database-sql in the sidebar.
const dbIndex = webSidebar.findIndex((i) => i.link === '/web/database-sql')
webSidebar.splice(dbIndex + 1, 0, { text: 'PostgreSQL 实战', link: '/web/postgresql' })

writeFileSync(
  join(root, 'docs', '.vitepress', 'sidebar-web.json'),
  JSON.stringify(webSidebar, null, 2) + '\n',
)
console.log(`web sidebar: ${webSidebar.length} chapters`)
