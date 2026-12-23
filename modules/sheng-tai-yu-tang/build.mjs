import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname)
const from = join(root, 'src')
const to = join(root, 'lib')

rmSync(to, { recursive: true, force: true })
mkdirSync(to, { recursive: true })
cpSync(from, to, { recursive: true })

const panelFrom = join(root, 'client', 'panel.js')
if (existsSync(panelFrom)) {
  const dist = join(root, 'dist')
  rmSync(dist, { recursive: true, force: true })
  mkdirSync(dist, { recursive: true })
  cpSync(panelFrom, join(dist, 'panel.js'))
}
