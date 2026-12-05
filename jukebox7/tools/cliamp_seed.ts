// Seeds one cliamp playlist per jukebox7 genre, the way the jukebox picks:
// a few artists drawn from the genre's list (plus a discovery or two), each
// searched on YouTube Music's songs tab, a few songs kept per artist. Merges
// with what the playlist already holds (the jukebox appends what it plays).
//
//   node --experimental-strip-types jukebox7/tools/cliamp_seed.ts [artists=8] [songs=3] [genre…]
//
// Runs outside the engine, with yt-dlp and cliamp on the host.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GENRES } from '../hooks/genres.ts'
import { playlistName, playlistToml, type Entry } from '../hooks/cliamp.ts'

const [artistsArg, songsArg, ...only] = process.argv.slice(2)
const ARTISTS = Number(artistsArg ?? 8)
const SONGS = Number(songsArg ?? 3)
const DIR = join(process.env.XDG_CONFIG_HOME ?? join(process.env.HOME ?? '', '.config'), 'cliamp', 'playlists')

const shuffle = <T>(xs: T[]): T[] => xs.map(x => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x)

const search = (artist: string): Entry[] => {
  const r = spawnSync('yt-dlp', ['--flat-playlist', '--no-warnings', '--playlist-end', '10', '--print', '%(id)s\t%(title)s',
    `https://music.youtube.com/search?q=${encodeURIComponent(artist)}#songs`], { encoding: 'utf8', timeout: 60_000 })
  return (r.stdout ?? '').split('\n').map(l => l.split('\t')).filter(([id, t]) => /^[\w-]{11}$/.test(id ?? '') && t)
    .slice(0, SONGS).map(([id, t]) => ({ id: id!, title: `${artist} - ${t}` }))
}

const existing = (file: string): Entry[] => {
  if (!existsSync(file)) return []
  const out: Entry[] = []
  for (const block of readFileSync(file, 'utf8').split('[[track]]').slice(1)) {
    const id = block.match(/watch\?v=([\w-]{11})/)?.[1]
    const title = block.match(/^title = "((?:[^"\\]|\\.)*)"/m)?.[1]?.replace(/\\(.)/g, '$1') ?? ''
    const artist = block.match(/^artist = "((?:[^"\\]|\\.)*)"/m)?.[1]?.replace(/\\(.)/g, '$1')
    if (id) out.push({ id, title: artist ? `${artist} - ${title}` : title })
  }
  return out
}

mkdirSync(DIR, { recursive: true })
for (const g of GENRES.filter(g => only.length === 0 || only.includes(g.label))) {
  const picks = [...shuffle(g.artists).slice(0, ARTISTS), ...shuffle(g.discover ?? []).slice(0, 2)]
  const file = join(DIR, `${playlistName(g.label)}.toml`)
  const have = existing(file)
  const seen = new Set(have.map(e => e.id))
  const added: Entry[] = []
  for (const a of picks) for (const e of search(a)) if (!seen.has(e.id)) { seen.add(e.id); added.push(e) }
  writeFileSync(file, playlistToml([...have, ...added]))
  console.log(`${g.label}: +${added.length} (${have.length + added.length} in all)`)
}
