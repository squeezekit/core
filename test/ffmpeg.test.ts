import { chmod } from 'node:fs/promises'
import { arch, platform } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { ffmpegHint, findFfmpeg } from '../src/ffmpeg.ts'
import { folder } from './helpers.ts'

/** A program that answers like ffmpeg. */
const program = (version: string): string => `#!/bin/sh
case "$*" in
  *-version*) echo "ffmpeg version ${version} Copyright (c) the FFmpeg developers" ;;
  *-encoders*) printf 'Encoders:\\n V..... = Video\\n ------\\n A....D libopus              libopus Opus (codec opus)\\n V....D libx264              H.264\\n' ;;
  *-filters*) printf 'Filters:\\n  T. = Timeline support\\n .. libvmaf           VV->V      Calculate the VMAF\\n TSC scale            V->V       Scale\\n' ;;
  *fail*) echo "first" >&2; echo "No such file" >&2; exit 3 ;;
  *) echo "$*" ;;
esac
`

async function project(files: Record<string, string>): Promise<string> {
  const root = await folder({ 'package.json': '{}', ...files })
  await Promise.all(
    Object.keys(files)
      .filter((name) => name.endsWith('ffmpeg'))
      .map((name) => chmod(path.join(root, name), 0o755)),
  )
  return root
}

const LGPL = 'node_modules/@seydx/node-av-ffmpeg-lgpl'

describe.skipIf(platform() === 'win32')('findFfmpeg', () => {
  it('uses the option, then the variable, and then a package', async () => {
    const root = await project({
      'one/ffmpeg': program('1.0'),
      'two/ffmpeg': program('2.0'),
      [`${LGPL}/package.json`]: '{}',
      [`${LGPL}-${platform()}-${arch()}/package.json`]: '{}',
      [`${LGPL}-${platform()}-${arch()}/ffmpeg`]: program('3.0'),
      'node_modules/ffmpeg-static/package.json': '{}',
      'node_modules/ffmpeg-static/ffmpeg': program('4.0'),
    })
    const env = { SQUEEZEKIT_FFMPEG: path.join(root, 'two/ffmpeg') }
    expect((await findFfmpeg({ root, chosen: './one/ffmpeg', env }))?.version).toBe('1.0')
    expect((await findFfmpeg({ root, env }))?.version).toBe('2.0')
    expect((await findFfmpeg({ root, env: {} }))?.version).toBe('3.0')
  })

  it('takes the next package when one does not work', async () => {
    const root = await project({
      [`${LGPL}/package.json`]: '{}',
      [`${LGPL}-${platform()}-${arch()}/package.json`]: '{}',
      [`${LGPL}-${platform()}-${arch()}/ffmpeg`]: 'not a program',
      'node_modules/ffmpeg-static/package.json': '{}',
      'node_modules/ffmpeg-static/ffmpeg': program('4.0'),
    })
    expect((await findFfmpeg({ root, env: {} }))?.version).toBe('4.0')
  })

  it('says when a chosen program does not work', async () => {
    const root = await project({ ffmpeg: '#!/bin/sh\necho hello\n' })
    await expect(findFfmpeg({ root, chosen: './ffmpeg', env: {} })).rejects.toThrow(
      '"ffmpeg" is "./ffmpeg", but that does not work: it is not ffmpeg',
    )
    await expect(findFfmpeg({ root, env: { SQUEEZEKIT_FFMPEG: './none/ffmpeg' } })).rejects.toThrow(
      'SQUEEZEKIT_FFMPEG is "./none/ffmpeg", but that does not work',
    )
  })

  it('knows the encoders, and runs commands', async () => {
    const root = await project({ 'one/ffmpeg': program('1.0') })
    const ffmpeg = (await findFfmpeg({ root, chosen: './one/ffmpeg', env: {} }))!
    expect([...ffmpeg.encoders]).toEqual(['libopus', 'libx264'])
    expect([...ffmpeg.filters]).toEqual(['libvmaf', 'scale'])
    const chunks: Buffer[] = []
    await ffmpeg.run(['-i', 'a b'], (chunk) => chunks.push(chunk))
    expect(Buffer.concat(chunks).toString()).toBe('-hide_banner -nostdin -nostats -y -i a b\n')
    await expect(ffmpeg.run(['fail'])).rejects.toThrow('No such file')
  })
})

it('has a command for each system', () => {
  expect(['darwin', 'win32', 'linux'].map((system) => ffmpegHint(system as NodeJS.Platform))).toEqual([
    'brew install ffmpeg',
    'winget install ffmpeg',
    'sudo apt install ffmpeg',
  ])
})
