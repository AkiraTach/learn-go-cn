// Convert gobyexample-cn source examples into VitePress markdown pages.
//
// Source format (same as upstream Go by Example):
//   source/examples.txt          ordered list, "English Title->中文标题"
//   source/examples/<slug>/<slug>.go   Go source; // comments are the docs
//   source/examples/<slug>/<slug>.sh   shell session; # comments are docs
//
// Segment parsing replicates tools/generate.go parseSegs from upstream:
// a line matching ^(\s*(//|#)\s|\s*//$) is docs, anything else is code;
// blank lines reset the current run, and a new segment starts when the
// kind switches after the current segment already holds that kind.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'source')
const docsDir = join(root, 'docs')

const docsPat = /^(\s*(\/\/|#)\s|\s*\/\/$)/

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
      const trimmed = line.replace(docsPat, '')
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

function renderSegs(segs, lang, slugs) {
  const out = []
  for (const seg of segs) {
    if (seg.docs.trim() !== '') {
      let docs = joinDocLines(seg.docs)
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
  writeFileSync(join(docsDir, entry.slug + '.md'), page)
}

const sidebar = entries.map((e) => ({ text: e.title, link: '/' + e.slug }))
writeFileSync(
  join(docsDir, '.vitepress', 'sidebar.json'),
  JSON.stringify(sidebar, null, 2) + '\n',
)

console.log(`converted ${entries.length} examples`)
if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}
