// Write THIRD_PARTY_NOTICES.md for the libraries bundled into the web app.
// The minified bundle drops license comments, so the notices ship alongside it.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const bundled = ['svelte', 'marked', 'highlight.js', 'dompurify']

let out = '# Third-party notices\n\nThe Talaria web app bundles the following libraries.\n'
for (const name of bundled) {
  const dir = join(root, 'node_modules', name)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f))
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `See ${pkg.homepage || name}`
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? ''
  out += `\n## ${name} ${pkg.version} (${pkg.license})\n\n${repo.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '')}\n\n\`\`\`\n${text}\n\`\`\`\n`
}
writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), out)
console.log('wrote THIRD_PARTY_NOTICES.md')
