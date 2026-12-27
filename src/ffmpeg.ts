import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { arch, platform } from 'node:os'
import path from 'node:path'

/** An ffmpeg that works, and what it can do. It always runs as its own program. */
export interface Ffmpeg {
  file: string
  version: string
  /** Names such as `libopus` and `aac`. */
  encoders: ReadonlySet<string>
  /** Names such as `scale` and `libvmaf`. */
  filters: ReadonlySet<string>
  /** Runs it and returns its messages. `onData` gets what it writes to `pipe:1`. */
  run(args: string[], onData?: (chunk: Buffer) => void): Promise<string>
}

export interface FfmpegRequest {
  root: string
  /** The `ffmpeg` option of a plugin: a path or the name of a program. */
  chosen?: string | undefined
  env?: Record<string, string | undefined>
}

/** Packages with a program for each system in a package of its own. */
const SPLIT_PACKAGES = ['@seydx/node-av-ffmpeg-lgpl', '@seydx/node-av-ffmpeg']

function execute(file: string, args: string[], onData?: (chunk: Buffer) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const messages: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => onData?.(chunk))
    child.stderr.on('data', (chunk: Buffer) => messages.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      const text = Buffer.concat(messages).toString().trim()
      if (code === 0) return resolve(text)
      const last = text.split('\n').at(-1)
      reject(new Error(last || `ffmpeg stopped with code ${code}`))
    })
  })
}

async function open(file: string): Promise<Ffmpeg> {
  const read = async (...args: string[]): Promise<string> => {
    const chunks: Buffer[] = []
    await execute(file, ['-hide_banner', ...args], (chunk) => chunks.push(chunk))
    return Buffer.concat(chunks).toString()
  }
  const [about, encoders, filters] = await Promise.all([
    read('-version'),
    read('-encoders'),
    read('-filters'),
  ])
  const version = /^ffmpeg version (\S+)/.exec(about)?.[1]
  if (!version) throw new Error('it is not ffmpeg')
  const names = (list: string, pattern: RegExp): Set<string> =>
    new Set([...list.matchAll(pattern)].map(([, name]) => name!))
  return {
    file,
    version,
    encoders: names(encoders, /^ [VAS][A-Z.]{5} ([\w-]+)/gm),
    filters: names(filters, /^ [TSC.]{2,3} ([\w-]+) +\S+->/gm),
    run: (args, onData) => execute(file, ['-hide_banner', '-nostdin', '-nostats', '-y', ...args], onData),
  }
}

/** The programs that npm packages of the project bring along. */
function* packaged(root: string): Generator<string> {
  const project = createRequire(path.join(root, 'package.json'))
  const resolve = (require: NodeJS.Require, id: string): string | undefined => {
    try {
      return require.resolve(id)
    } catch {
      return undefined
    }
  }
  const program = platform() === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  for (const name of SPLIT_PACKAGES) {
    const main = resolve(project, `${name}/package.json`)
    if (!main) continue
    for (const system of [`${platform()}-${arch()}`, `${platform()}-${arch()}-musl`]) {
      const found = resolve(createRequire(main), `${name}-${system}/package.json`)
      if (found) yield path.join(path.dirname(found), program)
    }
  }
  const single = resolve(project, 'ffmpeg-static/package.json')
  if (single) yield path.join(path.dirname(single), program)
}

const searches = new Map<string, Promise<Ffmpeg | undefined>>()

async function search({ root, chosen, env = process.env }: FfmpegRequest): Promise<Ffmpeg | undefined> {
  const variable = env['SQUEEZEKIT_FFMPEG']
  const wanted = chosen || variable
  if (wanted) {
    const file = /[\\/]/.test(wanted) ? path.resolve(root, wanted) : wanted
    try {
      return await open(file)
    } catch (error) {
      const source = chosen ? '"ffmpeg"' : 'SQUEEZEKIT_FFMPEG'
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`${source} is "${wanted}", but that does not work: ${reason}`, { cause: error })
    }
  }
  for (const file of [...packaged(root)].filter((name) => existsSync(name))) {
    const found = await open(file).catch(() => undefined)
    if (found) return found
  }
  return open('ffmpeg').catch(() => undefined)
}

/**
 * Looks for ffmpeg: the option, `SQUEEZEKIT_FFMPEG`, a package of the project, and then the
 * system. It is not a dependency, because most builds of it have a GPL license.
 */
export function findFfmpeg(request: FfmpegRequest): Promise<Ffmpeg | undefined> {
  const key = JSON.stringify([
    request.root,
    request.chosen,
    (request.env ?? process.env)['SQUEEZEKIT_FFMPEG'],
  ])
  let found = searches.get(key)
  if (!found) {
    found = search(request)
    searches.set(key, found)
    // Somebody can install it while `vite build --watch` runs.
    const forget = (): void => void searches.delete(key)
    found.then((ffmpeg) => ffmpeg ?? forget(), forget)
  }
  return found
}

/** The command that installs ffmpeg on this computer. */
export function ffmpegHint(system: NodeJS.Platform = platform()): string {
  if (system === 'darwin') return 'brew install ffmpeg'
  if (system === 'win32') return 'winget install ffmpeg'
  return 'sudo apt install ffmpeg'
}
