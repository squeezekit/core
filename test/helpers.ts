import { mkdir, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { afterAll } from 'vite-plus/test'

/** Creates an empty folder with some files in it, and removes it after the tests of a file. */
export async function folder(files: Record<string, string> = {}): Promise<string> {
  const root = path.join(import.meta.dirname, '.tmp', randomUUID().slice(0, 8))
  await mkdir(root, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await writeFile(path.join(root, name), content)
  }
  afterAll(() => rm(root, { recursive: true, force: true }))
  return root
}
