// Assemble the Hermes plugin folder: release/talaria/
//   plugin.yaml, __init__.py            → agent-side manifest (enable/disable)
//   dashboard/manifest.json, loader.js  → dashboard tab
//   dashboard/app/                      → the Talaria web app (vite build output)
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'release', 'talaria')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'dashboard'), { recursive: true })
cpSync(join(root, 'plugin', '__init__.py'), join(out, '__init__.py'))
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'))
cpSync(join(root, 'THIRD_PARTY_NOTICES.md'), join(out, 'THIRD_PARTY_NOTICES.md'))
writeFileSync(join(out, 'plugin.yaml'), readFileSync(join(root, 'plugin', 'plugin.yaml'), 'utf8').replace(/^version: .*$/m, `version: ${version}`))
const manifest = JSON.parse(readFileSync(join(root, 'plugin', 'manifest.json'), 'utf8'))
manifest.version = version
writeFileSync(join(out, 'dashboard', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
cpSync(join(root, 'plugin', 'loader.js'), join(out, 'dashboard', 'loader.js'))
cpSync(join(root, 'dist', 'app'), join(out, 'dashboard', 'app'), { recursive: true })
console.log(`packaged ${out} (v${version})`)
