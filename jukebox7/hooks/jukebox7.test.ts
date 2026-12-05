import type { On } from 'claude-code'
import { test, expect, mock } from 'claude-code/testing'
import { pauseArgv, parseIntent, pickTrack, byArtist, startArgv, killVlcArgv, stopVlcArgv, detachedKillVlcArgv, progress, isSong, GENRES, volumeArgv, duckArgv, DUCK, buttonRows, isCandidate, durationArgv, clampVolume, rain, musicSearch, parseTracks, parseRadio, introEvent, listing } from './register'
import { parseJukebox } from './remote'
import { percentToDb, metaJson, handoffArgv } from './vlc'
import { appendArgv, writeArgv, trackToml, playlistName } from './cliamp'
import { unmark, shuffled, FAVORITES, freshArtists, freshSongs, radioDiscovery, parseRadioRows, parseAlbum, albumListArgv, albumChoices, albumBase, parseAlbumInfo, artistKey } from './register'

const RESULTS = [
  'DRFHklnN-SM\tTranquility - Deep Healing Ambient\t420',
  'A8ChCZExAsw\tThe Aero Skyway - Aero Ambient\t12000',
].join('\n')

// The engine beneath: Haiku answers `intent`, yt-dlp the results above, the
// detached pipeline its process group 4242, the shell `kind` as
// CLAUDE_CODE_SESSION_KIND, and every command line is kept.
// $.store, in memory: what a session keeps for the next one.
const memoryStore = (on: On, kept: Record<string, unknown> = {}) => {
  on('store.get', ($, e) => ({ value: kept[(e as { key: string }).key] }) as never)
  on('store.set', ($, e) => {
    const w = e as { key: string; value: unknown }
    kept[w.key] = w.value
    return { value: undefined } as never
  })
  return kept
}
const engine = (on: On, intent: string, kind = '', fails: (argv: string[]) => boolean = () => false): { argv: string[][]; toasts: string[]; say: (next: string) => void } => {
  const said = { intent }
  const argv: string[][] = []
  const toasts: string[] = []
  on('command.register', ($, e) => ({ value: { command: e.name } }) as never)
  on('model.complete', () => ({ value: { isAnswered: true, text: said.intent, usage: {} } }) as never)
  on('process.run', ($, e) => {
    const a = [...(e as { argv: string[] }).argv]
    argv.push(a)
    const stdout = a[0] === 'yt-dlp' ? RESULTS : a[0] === 'bash' ? '4242\n' : a[0] === 'sh' ? kind : ''
    return { value: { exitCode: fails(a) ? 7 : 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  on('clock.now', () => ({ value: 1_000_000 }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  memoryStore(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  on('prompt.submit', ($, e) => ({ text: e.text }))
  return { argv, toasts, say: next => (said.intent = next) }
}

const typed = (text: string) => ({ text, wait: false, origin: { kind: 'composer' } }) as never
// /music as the user types it.
const music = (args: string) => ({ command: 'music', args, origin: { kind: 'composer' } }) as never

test('a prompt without a music word reaches the session untouched', async ($, on) => {
  const { argv } = engine(on, '{"action":"play","query":"x","long":true}')
  const r = await $.prompt.submit(typed('refactor the mesh7 pane'))
  expect(r.text).toBe('refactor the mesh7 pane')
  expect(argv).toEqual([])
})

test('asking for ambient plays the first song of five to twenty minutes through a hidden VLC, no browser', async ($, on) => {
  const { argv, toasts } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  const r = await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  expect(r.drop).toContain('Tranquility')
  expect(argv[0]?.at(-1)).toBe('ytsearch8:ambient music')
  expect(argv[1]).toEqual(stopVlcArgv)
  expect([argv[2]?.[2], argv[2]?.at(-1)]).toEqual([startArgv('DRFHklnN-SM')[2], 'DRFHklnN-SM'])
  expect(argv[2]?.[2]).toContain('vlc.exe')
  expect(toasts).toEqual(['music now playing: Tranquility - Deep Healing Ambient'])
})

test('a second request ends the first song and stops VLC, which stays up, before starting', async ($, on) => {
  const { argv } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  await $.prompt.submit(typed('mets de la musique ambient'))
  expect(argv).toContainEqual(['kill', '-TERM', '--', '-4242'])
  expect(argv).toContainEqual(stopVlcArgv)
  expect(argv).not.toContainEqual(killVlcArgv)
})

test('pause asks VLC to pause, stop ends the group and stops VLC', async ($, on) => {
  const { argv, say } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  say('{"action":"toggle"}')
  const paused = await $.prompt.submit(typed('pause la musique'))
  expect(paused.drop).toContain('paused')
  expect(argv).toContainEqual(pauseArgv(true))
  say('{"action":"stop"}')
  await $.prompt.submit(typed('coupe la musique'))
  expect(argv.slice(-3)).toEqual([['kill', '-CONT', '--', '-4242'], ['kill', '-TERM', '--', '-4242'], stopVlcArgv])
})

test('a first song, nothing playing from here, still stops a song a lost session left on the VLC', async ($, on) => {
  const { argv } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  expect(argv[1]).toEqual(stopVlcArgv)
  expect([argv[2]?.[2], argv[2]?.at(-1)]).toEqual([startArgv('DRFHklnN-SM')[2], 'DRFHklnN-SM'])
  expect(stopVlcArgv.join(' ')).toContain('command=pl_stop')
})

test('a song plays from the cache through one VLC that never loops, and the session end takes VLC down by its port', async () => {
  const script = startArgv('DRFHklnN-SM')[2]
  expect(script).toContain('jukebox7/songs')
  expect(script).toContain('--no-loop --no-repeat')
  expect(script).not.toContain('--play-and-exit')
  expect(script).toContain('command=in_play')
  expect(killVlcArgv.join(' ')).toContain('127.0.0.1:18797')
  expect(killVlcArgv.join(' ')).toContain('taskkill.exe')
})

test('on a Linux host the same commands reach a native VLC: its own binary, plain paths, plain curl, the port read by ss', () => {
  const script = startArgv('DRFHklnN-SM')[2]
  // vlc.exe when it is there, else the vlc on the PATH, without the Windows-only flag.
  expect(script).toContain('[ -x "$V" ] || { V=vlc; Q=; }')
  expect(script).toContain('wslpath -w "$f" 2>/dev/null || printf %s "$f"')
  // The script still runs inside single quotes.
  expect(script.split("'").length).toBe(3)
  expect(volumeArgv(70).join(' ')).toContain('c=curl; o=/dev/null')
  expect(pauseArgv(true)).toContain('sh')
  expect(killVlcArgv.join(' ')).toContain('ss -ltnpH "sport = :18797"')
})

test('cliamp, when open, takes the song before VLC and is watched by the file it plays', () => {
  const script = startArgv('DRFHklnN-SM')[2]
  const cl = script.indexOf('cliamp status')
  expect(cl).toBeGreaterThan(-1)
  expect(cl).toBeLessThan(script.indexOf('command=in_play'))
  expect(script).toContain('track.play')
  expect(script).toContain('jukebox7/handoff')
  expect(metaJson('abcdefghijk', 'Loscil - Endless "Falls"')).toBe('"title": "Endless \\"Falls\\"", "artist": "Loscil"')
  expect(metaJson('abcdefghijk')).toBe('"title": "abcdefghijk", "artist": ""')
  expect(script).toContain('runtime.status')
  expect(script).toContain('printf cliamp >')
  expect(script).toContain('printf vlc >')
  // Still one pair of single quotes around the whole script.
  expect(script.split("'").length).toBe(3)
})

test('pause, volume and stop reach cliamp when it took the song, VLC otherwise', () => {
  for (const argv of [pauseArgv(true), volumeArgv(70), stopVlcArgv, killVlcArgv]) {
    const s = argv.join(' ')
    expect(s).toContain('jukebox7/player')
    expect(s).toContain('cliamp')
    expect(s).toContain('exec "$@"')
  }
  expect(pauseArgv(true).join(' ')).toContain('cliamp pause')
  expect(pauseArgv(false).join(' ')).toContain('cliamp play')
  expect(killVlcArgv.join(' ')).toContain('cliamp stop')
})

test('the volume percent becomes cliamp decibels: 100 % is 0 dB, silence floors at -60', () => {
  expect(percentToDb(100)).toBe(0)
  expect(percentToDb(50)).toBe(-6)
  expect(percentToDb(0)).toBe(-60)
  expect(percentToDb(125)).toBe(1.9)
  expect(volumeArgv(50).join(' ')).toContain('\\"value\\": -6')
})

test('each song joins its genre playlist for cliamp, a YouTube URL with artist and title split', async ($, on) => {
  const { argv } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  const add = argv.find(a => a.join(' ').includes('jukebox7-cliamp'))
  expect(add).toBeDefined()
  expect(add?.join(' ')).toContain('cliamp/playlists')
  expect(playlistName(null)).toBe('jukebox7 - requests')
  expect(trackToml({ id: 'abcdefghijk', title: 'Loscil - Endless "Falls"' })).toBe('[[track]]\npath = "https://www.youtube.com/watch?v=abcdefghijk"\ntitle = "Endless \\"Falls\\""\nartist = "Loscil"\n')
  expect(appendArgv('ambient', { id: 'abcdefghijk', title: 'x' })[2]).toContain('command -v cliamp')
  expect(writeArgv('favorites', []).at(-1)).toBe('')
})

test('a hand on cliamp leaves its mark, read once by the poll', () => {
  const s = handoffArgv().join(' ')
  expect(s).toContain('jukebox7/handoff')
  expect(s).toContain('rm -f')
  expect(startArgv('DRFHklnN-SM')[2]).toContain('printf %s "$1" >')
})

test('Haiku saying none lets the prompt through', async ($, on) => {
  const { argv } = engine(on, '{"action":"none"}')
  const r = await $.prompt.submit(typed('joue ce motif dans Renoise'))
  expect(r.text).toBe('joue ce motif dans Renoise')
  expect(argv).toEqual([])
})

test('a control word with nothing playing sends no signal and reaches the assistant', async ($, on) => {
  const { argv } = engine(on, '{"action":"stop"}')
  const r = await $.prompt.submit(typed('stop'))
  expect(r.drop).toBeUndefined()
  expect(r.text).toBe('stop')
  expect(argv).toEqual([])
})

test('parseIntent, pickTrack and the genre hotkeys', () => {
  expect(parseIntent('sure: {"action":"next"}')).toEqual({ action: 'next' })
  expect(parseIntent('{"action":"stop"}')).toEqual({ action: 'stop' })
  expect(parseIntent('{"action":"play","query":" "}')).toEqual({ action: 'none' })
  expect(pickTrack(RESULTS, false)?.id).toBe('DRFHklnN-SM')
  expect(pickTrack('abc\tbad id\t3', true)).toBe(undefined)
  expect(pickTrack(RESULTS, true)?.id).toBe('DRFHklnN-SM')
  expect(isSong({ id: 'x', title: 'mix', seconds: 12000 })).toBe(false)
  expect(new Set(GENRES.map(g => g.key)).size).toBe(GENRES.length)
})

test('leaving the session ends the pipeline and detaches the VLC kill', async ($, on) => {
  const { argv } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  on('session.end', ($, e) => ({ sessionId: e.sessionId }) as never)
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's', resume: { id: 's' } } as never)
  expect(argv).toContainEqual(['kill', '-TERM', '--', '-4242'])
  expect(argv.at(-1)).toEqual(detachedKillVlcArgv)
})

test('the progress bar fills with the elapsed time and holds still while paused', () => {
  const p = { tracks: [], index: 0, pgid: 1, isPlaying: true, genre: null, startedAt: 0, pausedAt: null }
  expect(progress(p, 210_000, 420)).toEqual({ done: '▰'.repeat(6), left: '▱'.repeat(6), time: '03:30 / 07:00' })
  expect(progress({ ...p, isPlaying: false, pausedAt: 60_000 }, 400_000, 420).time).toBe('01:00 / 07:00')
  expect(progress(p, 90_000, null)).toEqual({ done: '', left: '', time: '01:30' })
  expect(progress(p, 999_000, 420).left).toBe('')
})

test('each start sets the kept volume again, once VLC listens', async ($, on) => {
  const { argv } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  expect(argv[2]?.[2]).toContain('--extraintf http')
  expect(argv[3]?.slice(3)).toEqual(volumeArgv(70, true))
})

test('louder and quieter move the volume by steps, kept within 0 and 125', async ($, on) => {
  const { argv, say } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  say('{"action":"volume","delta":20}')
  const r = await $.prompt.submit(typed('monte le son'))
  expect(r.drop).toBe('jukebox7: volume 90%')
  expect(argv.at(-1)).toEqual(volumeArgv(90))
  expect((await $.command.run(music('vol 200'))).text).toBe('Volume 125%.')
  expect((await $.command.run(music('vol -130'))).text).toBe('Volume 0%.')
  expect(volumeArgv(125).at(-1)).toContain('val=320')
  expect(clampVolume(-5)).toBe(0)
})

test('the code rain fills the given size, one glyph per cell, every other column blank', () => {
  const grid = rain(20, 8, 5)
  expect(grid).toHaveLength(8)
  for (const runs of grid) {
    const line = runs.map(r => r.text).join('')
    expect([...line]).toHaveLength(20)
    expect([...line].filter((_, c) => c % 2 === 1).every(ch => ch === ' ')).toBe(true)
  }
  expect(grid.flat().some(r => r.level === 2)).toBe(true)
})

test('a station pick searches the songs tab of YouTube Music, query encoded', () => {
  const argv = musicSearch('Mark Morgan Planescape Torment')
  expect(argv.at(-1)).toBe('https://music.youtube.com/search?q=Mark%20Morgan%20Planescape%20Torment#songs')
  expect(parseTracks('q_0Rgrl0zLw\tDeionarra\'s Theme\tNA')).toEqual([{ id: 'q_0Rgrl0zLw', title: "Deionarra's Theme", seconds: null }])
})

test('the radio puts other artists first and drops the song itself and the covers', () => {
  const out = [
    '68qcaxPr68A\tSpirit Warrior\t319\tFixions - Topic',
    'Ss2JVFHlZRU\tSacrifice\t258\tFixions - Topic',
    'HRsC2g79V3Y\tFuture Club\t290\tPerturbator',
    'aaaaaaaaaaa\tThe Streets of Whiterun\t200\tCelestial Aeon Project celtic music & epic music',
    'bbbbbbbbbbb\tNightcall (Piano Cover)\t240\tSomeone',
    'ccccccccccc\tCity Forgotten\t282\tStraplocked - Topic',
  ].join('\n')
  expect(parseRadio(out).map(t => t.title)).toEqual(['Perturbator - Future Club', 'Straplocked - City Forgotten', 'Fixions - Sacrifice'])
})

test('every genre carries discoveries, none of them already in its own list', () => {
  for (const g of GENRES) {
    expect((g.discover ?? []).length).toBeGreaterThan(0)
    expect((g.discover ?? []).filter(a => g.artists.includes(a))).toEqual([])
  }
})

test('a background session (a daemon spare) turns no prompt into a song', async ($, on) => {
  const { argv, toasts } = engine(on, '{"action":"play","query":"ambient music","long":true}', 'bg')
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/home/u' } as never)
  const r = await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  expect(r.text).toBe('joue moi un peu de musique ambient')
  expect(argv.filter(a => a[0] !== 'sh')).toEqual([])
  expect(toasts).toEqual([])
})

test('while avatar7 speaks the music drops to a share of its level, then returns to it', () => {
  expect(duckArgv(80, true)).toEqual(volumeArgv(80 * DUCK))
  expect(duckArgv(80, false)).toEqual(volumeArgv(80))
  expect(DUCK).toBeLessThan(1)
})

test('the controls wrap on a narrow pane, and the rows they take are counted', () => {
  const controls = ['pause', 'next', 'similar', 'stop', 'vol−', 'vol+']
  expect(buttonRows(controls, 60)).toBe(1)
  // 44 columns: `u: vol+` goes to a second row.
  expect(buttonRows(controls, 44)).toBe(2)
  expect(buttonRows(controls, 20)).toBeGreaterThan(2)
})

test('the sieve keeps short music commands and lets talk through', () => {
  for (const cmd of ['joue moi un peu de musique ambient', 'pause', 'next', 'monte le son', 'baisse le son', 'plus fort', 'mets du lofi', 'stop the music', 'volume 40', 'joue I Was Born des Unicorns', 'mets des Daft Punk']) {
    expect(isCandidate(cmd)).toBe(true)
  }
  for (const talk of [
    'refactor the mesh7 pane',
    'oui, pousse et baisse la musique quand l avatar parle sinon on entend rien',
    'son code est trop fort pour moi',
    'mets le fichier dans le dossier',
    'lance les tests',
    'oui push',
  ]) {
    expect(isCandidate(talk)).toBe(false)
  }
})

test('a track listed without duration asks yt-dlp for its own, for the progress bar', async ($, on) => {
  const argv: string[][] = []
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"action":"play","query":"I Was Born","long":false}', usage: {} } }) as never)
  on('process.run', ($, e) => {
    const a = [...(e as { argv: string[] }).argv]
    argv.push(a)
    const stdout =
      a[0] !== 'yt-dlp' ? (a[0] === 'bash' ? '4242\n' : '') : a.includes('--skip-download') ? '245\n' : 'e9OLLTKryiA\tI Was Born (A Unicorn)\tNA'
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  on('clock.now', () => ({ value: 1_000_000 }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  memoryStore(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.prompt.submit(typed('joue I Was Born des Unicorns'))
  expect(argv).toContainEqual(durationArgv('e9OLLTKryiA'))
})

test('each song that starts is handed to avatar7 to introduce, by say, without the discovery mark', async ($, on) => {
  engine(on, '{"action":"play","query":"ambient music","long":true}')
  const says: { mood: string; event: string }[] = []
  on('state.set', ($, e, next) => {
    const w = e as { plugin: string; key: string; value: { mood: string; event: string } }
    if (w.plugin === 'jukebox7' && w.key === 'say') says.push(w.value)
    return next(e)
  })
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  expect(says).toEqual([{ mood: 'watch', event: introEvent('Tranquility - Deep Healing Ambient'), at: expect.any(Number) } as never])
  expect(introEvent('✦ Grimes - Oblivion')).toContain('"Grimes - Oblivion"')
})

test('a session that never played leaves the VLC alone when it ends', async ($, on) => {
  const { argv } = engine(on, '{"action":"none"}')
  on('session.end', ($, e) => ({ sessionId: e.sessionId }) as never)
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's', resume: { id: 's' } } as never)
  expect(argv).not.toContainEqual(detachedKillVlcArgv)
})

test('next walks songs only, and past the last one the list ends instead of wrapping', async ($, on) => {
  const { argv } = engine(on, '{"action":"play","query":"ambient music","long":true}')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  // The 12000 s mix is no song: nothing follows Tranquility.
  const end = await $.command.run(music('next'))
  expect(end.text).toBe('End of the list.')
  expect(argv.filter(a => a[0] === 'bash' && a.at(-1) === 'DRFHklnN-SM')).toHaveLength(1)
  expect(argv.some(a => a.at(-1) === 'A8ChCZExAsw')).toBe(false)
})

test('a pause VLC does not answer leaves the state playing', async ($, on) => {
  engine(on, '{"action":"play","query":"ambient music","long":true}', '', a => a.some(x => x.includes('pl_forcepause')))
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  const r = await $.command.run(music('pause'))
  expect(r.text).toBe('VLC did not answer; nothing changed.')
  const again = await $.command.run(music(''))
  expect(again.text).toContain('Playing')
})

// The same world with a clock the test moves: yt-dlp answers `searchMs`
// later, and a process group lives while `alive(pgid)` says so.
const clockedEngine = (on: On, opts: { searchMs: number; alive: (pgid: number) => boolean; found?: () => string; held?: () => boolean; drain?: () => string; status?: (json: string) => void; chat?: (json: string) => void }) => {
  const clock = mock.clock(on)
  const argv: string[][] = []
  on('command.register', ($, e) => ({ value: { command: e.name } }) as never)
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"action":"none"}', usage: {} } }) as never)
  on('process.run', async ($, e) => {
    const a = [...(e as { argv: string[] }).argv]
    argv.push(a)
    const ok = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
    if (a[0] === 'yt-dlp') {
      await clock.sleep(opts.searchMs)
      return ok(opts.found?.() ?? RESULTS)
    }
    if (a[0] === 'kill' && a[1] === '-0') return ok('', opts.alive(Number((a[3] ?? '').slice(1))) ? 0 : 1)
    if (a[0] === 'sh' && a[3] === 'jukebox7-held') return ok(opts.held?.() ? 'up\n' : '')
    if (a[0] === 'sh' && (a[2] ?? '').includes('/jukebox/*.json')) return ok(opts.drain?.() ?? '')
    if (a[0] === 'sh' && (a[2] ?? '').includes('jukebox.part')) opts.status?.(String((e as { init?: { stdin?: string } }).init?.stdin ?? ''))
    if (a[0] === 'sh' && (a[2] ?? '').includes('/cmd')) opts.chat?.(String((e as { init?: { stdin?: string } }).init?.stdin ?? ''))
    // Each start its own process group: 1001, 1002...
    if (a[0] === 'bash' && /^[\w-]{11}$/.test(a.at(-1) ?? '')) return ok(`${1000 + argv.filter(x => x[0] === 'bash' && /^[\w-]{11}$/.test(x.at(-1) ?? '')).length}\n`)
    return ok()
  })
  on('ui.status', () => ({ value: undefined }) as never)
  memoryStore(on)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.invalidate', () => ({ value: undefined }) as never)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  const starts = () => argv.filter(a => a[0] === 'bash' && /^[\w-]{11}$/.test(a.at(-1) ?? '')).length
  const searches = () => argv.filter(a => a[0] === 'yt-dlp').length
  const kills = () => argv.filter(a => a[0] === 'kill' && a[1] === '-0').length
  const lastStart = () => argv.filter(a => a[0] === 'bash' && /^[\w-]{11}$/.test(a.at(-1) ?? '')).at(-1)?.at(-1)
  return { clock, starts, searches, kills, lastStart }
}
const pane = { plugin: 'jukebox7', surface: 'terminal', component: 'Pane', requestId: 'jukebox7', props: { bodyColumns: 100, scroll: { bodyRows: 20 } } } as never

test('a request during a slow search is refused plainly, and one song starts', async ($, on) => {
  const { clock, starts } = clockedEngine(on, { searchMs: 15_000, alive: () => true })
  await $.session.start({ cwd: '/home/u' } as never)
  const first = $.command.run(music('ambient'))
  await clock.settle()
  expect((await $.command.run(music('jazz'))).text).toBe('A song is already on its way.')
  await clock.advance(16_000)
  expect((await first).text).toContain('Tranquility')
  expect(starts()).toBe(1)
})

test('a genre song that ends starts one next song, however many polls the slow search spans', async ($, on) => {
  // The first song (group 1001) ends; any later one plays on.
  let isOver = false
  const { clock, starts, searches } = clockedEngine(on, { searchMs: 15_000, alive: pgid => !(isOver && pgid === 1001) })
  await $.session.start({ cwd: '/home/u' } as never)
  const ui = await $.ui.mount(pane)
  void ui.press({ key: GENRES[0]?.label ?? '' })
  await clock.advance(16_000)
  expect(starts()).toBe(1)
  const before = searches()
  isOver = true
  // Polls every 5 s; the search for the next song takes 15 (30 when the
  // station first asks the radio for a discovery, one pick in three): the
  // polls that see the first song over meanwhile start nothing more.
  await clock.advance(40_000)
  expect(searches() - before).toBeGreaterThanOrEqual(1)
  expect(searches() - before).toBeLessThanOrEqual(2)
  expect(starts()).toBe(2)
})

test('the last song of a search ends the list: the jukebox goes idle and stops polling', async ($, on) => {
  let isOver = false
  const { clock, starts, kills } = clockedEngine(on, { searchMs: 1_000, alive: () => !isOver })
  await $.session.start({ cwd: '/home/u' } as never)
  const first = $.command.run(music('ambient'))
  await clock.advance(1_500)
  expect((await first).text).toContain('Tranquility')
  // The mix after it is no song: nothing follows Tranquility.
  isOver = true
  await clock.advance(6_000)
  const polled = kills()
  await clock.advance(30_000)
  expect(kills()).toBe(polled)
  expect(starts()).toBe(1)
  expect((await $.command.run(music(''))).text).toContain('Nothing played')
})

test('a song playing here starts again when the relay is taken, so it goes to the phone; once', async ($, on) => {
  let isHeld = false
  const { clock, starts } = clockedEngine(on, { searchMs: 1_000, alive: () => true, held: () => isHeld })
  await $.session.start({ cwd: '/home/u' } as never)
  const first = $.command.run(music('ambient'))
  await clock.advance(2_500)
  expect((await first).text).toContain('Tranquility')
  expect(starts()).toBe(1)
  isHeld = true
  await clock.advance(1_500)
  expect(starts()).toBe(2)
  await clock.advance(5_000)
  expect(starts()).toBe(2)
})

test('a relay already held when the session starts restarts nothing', async ($, on) => {
  const { clock, starts } = clockedEngine(on, { searchMs: 1_000, alive: () => true, held: () => true })
  await $.session.start({ cwd: '/home/u' } as never)
  const first = $.command.run(music('ambient'))
  await clock.advance(2_500)
  expect((await first).text).toContain('Tranquility')
  await clock.advance(5_000)
  expect(starts()).toBe(1)
})

test('/music find lists what YouTube found, numbered, and plays nothing; /music pick plays one', async ($, on) => {
  const { argv } = engine(on, '{"action":"none"}')
  const r = await $.command.run(music('find deep ambient'))
  expect(r.text).toContain('1. Tranquility - Deep Healing Ambient (07:00)')
  expect(r.text).toContain('2. The Aero Skyway - Aero Ambient')
  expect(argv.at(-1)?.at(-1)).toBe('ytsearch8:deep ambient')
  expect(argv.some(a => a[0] === 'bash')).toBe(false)
  const p = await $.command.run(music('pick 2'))
  expect(p.text).toContain('The Aero Skyway')
  expect(argv.some(a => a[2] === startArgv('A8ChCZExAsw')[2] && a.at(-1) === 'A8ChCZExAsw')).toBe(true)
})

test('a pick before any search, or past the list, plays nothing and says why', async ($, on) => {
  const { argv } = engine(on, '{"action":"none"}')
  expect((await $.command.run(music('pick 1'))).text).toContain('/music find')
  await $.command.run(music('find deep ambient'))
  expect((await $.command.run(music('pick 9'))).text).toBe('Pick 1 to 2.')
  expect(argv.some(a => a[0] === 'bash')).toBe(false)
})

test('the phone may ask a search and a pick: a query cut to its length, an index from 0', () => {
  expect(parseJukebox('{"do":"find","query":"  darksynth  "}', [])).toEqual({ do: 'find', query: 'darksynth' })
  expect(parseJukebox(`{"do":"find","query":"${'x'.repeat(300)}"}`, [])).toEqual({ do: 'find', query: 'x'.repeat(120) })
  expect(parseJukebox('{"do":"find","query":"  "}', [])).toBeUndefined()
  expect(parseJukebox('{"do":"pick","index":3}', [])).toEqual({ do: 'pick', index: 3 })
  expect(parseJukebox('{"do":"pick","index":-1}', [])).toBeUndefined()
  expect(parseJukebox('{"do":"pick","index":1.5}', [])).toBeUndefined()
  expect(listing([{ id: 'a', title: 'Live', seconds: null }])).toBe('1. Live')
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the pane's search on ${surface}: f opens a field, Enter lists the results, a result plays`, async ($, on) => {
    const { clock, starts } = clockedEngine(on, { searchMs: 500, alive: () => true })
    await $.session.start({ cwd: '/home/u' } as never)
    const ui = await $.ui.mount({ ...(pane as object), surface } as never)
    expect(await ui.find({ key: 'query' })).toBeUndefined()
    await ui.press({ key: 'find' })
    expect(await ui.find({ key: 'query' })).toBeDefined()
    const asked = ui.input({ key: 'query', text: 'darksynth' })
    await clock.advance(1_000)
    await asked
    expect(await ui.find({ key: 'pick-A8ChCZExAsw' })).toBeDefined()
    expect(starts()).toBe(0)
    await ui.press({ key: 'pick-A8ChCZExAsw' })
    expect(starts()).toBe(1)
    await ui.press({ key: 'find' })
    expect(await ui.find({ key: 'query' })).toBeUndefined()
  })
}

test("the phone gets the avatar's station under the terminal's name, and pressing it plays that station", async ($, on) => {
  let press = ''
  const statuses: { genre: string; genres: string[] }[] = []
  const { clock, starts } = clockedEngine(on, {
    searchMs: 1_000, alive: () => true, held: () => true,
    drain: () => { const p = press; press = ''; return p },
    status: json => statuses.push(JSON.parse(json)),
  })
  on('state.get', ($, e, next) => {
    const r = e as { plugin: string; key: string }
    if (r.plugin === 'avatar7' && r.key === 'avatar') return { value: { value: 'hal' } } as never
    if (r.plugin === 'avatar7' && r.key === 'station') return { value: { value: { name: 'HAL 9000', artists: ['Wendy Carlos'] } } } as never
    return next(e)
  })
  await $.session.start({ cwd: '/home/u' } as never)
  await clock.advance(1_500)
  expect(statuses.at(-1)?.genres).toContain("HAL 9000's pick")
  expect(statuses.at(-1)?.genres).toContain('ambient')
  press = JSON.stringify({ do: 'genre', genre: "HAL 9000's pick" })
  await clock.advance(4_000)
  expect(starts()).toBe(1)
  expect(statuses.at(-1)?.genre).toBe("HAL 9000's pick")
})

test('back within five seconds goes to the song before; later it starts the song again; next walks forward again', async ($, on) => {
  const { clock, lastStart } = clockedEngine(on, { searchMs: 1_000, alive: () => true })
  await $.session.start({ cwd: '/home/u' } as never)
  const f = $.command.run(music('find ambient'))
  await clock.advance(1_500)
  await f
  await $.command.run(music('pick 1'))
  await $.command.run(music('pick 2'))
  expect(lastStart()).toBe('A8ChCZExAsw')
  expect((await $.command.run(music('back'))).text).toContain('Tranquility')
  expect(lastStart()).toBe('DRFHklnN-SM')
  await clock.advance(6_000)
  expect((await $.command.run(music('back'))).text).toContain('Tranquility')
  expect(lastStart()).toBe('DRFHklnN-SM')
  expect((await $.command.run(music('next'))).text).toContain('Aero Skyway')
  expect(lastStart()).toBe('A8ChCZExAsw')
})

test('★ keeps the song playing across sessions, again removes it; the favorites play as a station', async ($, on) => {
  engine(on, '{"action":"play","query":"ambient music","long":true}')
  expect((await $.command.run(music('favorites'))).text).toContain('No favorites yet')
  await $.prompt.submit(typed('joue moi un peu de musique ambient'))
  expect((await $.command.run(music('fav'))).text).toBe('Kept in the favorites.')
  expect((await $.command.run(music('fav'))).text).toBe('Removed from the favorites.')
  await $.command.run(music('fav'))
  await $.command.run(music('stop'))
  expect((await $.command.run(music('favorites'))).text).toBe('Favorites: Tranquility - Deep Healing Ambient')
  expect(unmark('✦ Grimes - Oblivion')).toBe('Grimes - Oblivion')
  expect(shuffled([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4])
})

test('the phone may press back and ★, and sees the favorites among the stations', () => {
  expect(parseJukebox('{"do":"back"}', [])).toEqual({ do: 'back' })
  expect(parseJukebox('{"do":"clear"}', [])).toEqual({ do: 'clear' })
  expect(parseJukebox('{"do":"fav"}', [])).toEqual({ do: 'fav' })
  expect(parseJukebox(JSON.stringify({ do: 'genre', genre: FAVORITES }), [FAVORITES])).toEqual({ do: 'genre', genre: FAVORITES })
})

test('a station goes round its artists before one comes back, and plays no song heard lately', () => {
  const pool = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
  // Half the list at most is set aside: the last five of ten.
  expect(freshArtists(pool, ['a', 'b', 'c', 'd', 'e', 'f'])).toEqual(['a', 'g', 'h', 'i', 'j'])
  // A list of one keeps playing its artist rather than nothing.
  expect(freshArtists(['solo'], ['solo'])).toEqual(['solo'])
  const songs = [{ id: 'x1', title: 'x', seconds: 200 }, { id: 'x2', title: 'y', seconds: 200 }]
  expect(freshSongs(songs, new Set(['x1']))).toEqual([songs[1]])
  expect(freshSongs(songs, new Set(['x1', 'x2']))).toEqual(songs)
})

test('a discovery comes from the radio: an artist the station lacks, a song not heard lately', () => {
  const rows = parseRadioRows([
    'seed0000001\tRoygbiv\t150\tBoards of Canada - Topic',
    'aaaaaaaaaa1\tAnother\t200\tboards of canada',
    'bbbbbbbbbb2\tNight\t240\tTycho - Topic',
    'cccccccccc3\tDawn\t210\tHelios - Topic',
    'dddddddddd4\tLoop\t230\tNA',
    'eeeeeeeeee5\tHymn\t260\tNapalm Records',
    'ffffffffff6\tGlow\t220\tChvrchesVEVO',
  ].join('\n'))
  // Boards of Canada is the station's own, in any case; Helios was heard lately; NA, a label and a
  // VEVO channel name no artist: only a YouTube Music artist channel (" - Topic") does.
  const own = ['Boards of Canada', 'Helios band']
  const heard = new Set(['cccccccccc3'])
  for (let i = 0; i < 20; i++) expect(radioDiscovery(rows, own, heard)?.artist).toBe('Tycho')
  expect(radioDiscovery(rows, [...own, 'Tycho'], heard)).toBeUndefined()
})

test('an album: its tracks in order, named after the album; the intent and the search that find it', () => {
  const a = parseAlbum([
    'HvldypUz9w8\tDebaser\t172\tAlbum - Doolittle',
    '2Yn3Ls5jZ4g\tTame\t117\tAlbum - Doolittle',
    'not a track line',
  ].join('\n'))
  expect(a.name).toBe('Doolittle')
  expect(a.tracks).toEqual([
    { id: 'HvldypUz9w8', title: 'Doolittle - Debaser', seconds: 172 },
    { id: '2Yn3Ls5jZ4g', title: 'Doolittle - Tame', seconds: 117 },
  ])
  expect(parseIntent('{"action":"album","query":"Pixies Doolittle"}')).toEqual({ action: 'album', query: 'Pixies Doolittle' })
  expect(albumListArgv('pixies doolittle').at(-1)).toBe('https://music.youtube.com/search?q=pixies%20doolittle#albums')
})

test('/music album with nothing found says so and plays nothing', async ($, on) => {
  const { argv } = engine(on, '{"action":"none"}')
  expect((await $.command.run(music('album nothing at all'))).text).toBe('No album found on YouTube Music for "nothing at all".')
  expect(argv.some(a => a[0] === 'bash')).toBe(false)
})

test('a phrase the phone heard: back and ★ are understood, and the phone may send it', () => {
  expect(parseIntent('{"action":"back"}')).toEqual({ action: 'back' })
  expect(parseIntent('{"action":"fav"}')).toEqual({ action: 'fav' })
  expect(parseJukebox('{"do":"voice","text":"  mets   du metal  "}', [])).toEqual({ do: 'voice', text: 'mets du metal' })
  expect(parseJukebox('{"do":"voice","text":"   "}', [])).toBeUndefined()
})

test('a phrase the phone heard that asks no music goes to the avatar as chat', async ($, on) => {
  let press = JSON.stringify({ do: 'voice', text: 'raconte moi ta journée' })
  const chats: string[] = []
  const { clock, starts } = clockedEngine(on, {
    searchMs: 1_000, alive: () => true, held: () => true,
    drain: () => { const p = press; press = ''; return p },
    chat: json => chats.push(json),
  })
  await $.session.start({ cwd: '/home/u' } as never)
  await clock.advance(2_000)
  expect(chats).toEqual([JSON.stringify({ cmd: 'chat', text: 'raconte moi ta journée' })])
  expect(starts()).toBe(0)
})

test('an artist named alone plays its own song, not the first video', () => {
  // ytsearch8:Deru on 05/12: a vlog first, then albums, then the artist's song.
  const deru = [
    'aaaaaaaaaaa\tCatching Up Around the House & Getting Ready for Christmas\t649',
    'bbbbbbbbbbb\tDeru - 1979 (Full Album)\t2505',
    'ccccccccccc\tDeru\t240',
    'ddddddddddd\tDeru - 1979\t291',
  ].join('\n')
  expect(pickTrack(deru, false, 'Deru')?.id).toBe('ddddddddddd')
  expect(pickTrack(deru, false, 'Deru 1979')?.id).toBe('aaaaaaaaaaa')  // no artist prefix: first result, as before
  expect(pickTrack(deru, false)?.id).toBe('aaaaaaaaaaa')
  expect(byArtist({ id: 'x', title: 'Pixies – Where Is My Mind?', seconds: 230 }, 'pixies')).toBe(true)
  expect(byArtist({ id: 'x', title: 'Deruta pottery', seconds: 230 }, 'Deru')).toBe(false)
})

test('the artist own channel counts as the artist', () => {
  const rows = [
    'aaaaaaaaaaa\tA kitchen tour\t500\tJulie Deru',
    'bbbbbbbbbbb\t1979\t291\tDeru - Topic',
  ].join('\n')
  expect(pickTrack(rows, false, 'Deru')?.id).toBe('bbbbbbbbbbb')
  expect(artistKey('PixiesOfficial')).toBe(artistKey('The Pixies - Topic'))
})

test('album choices: albums before singles, one version of each album', () => {
  const info = (url: string, line: string) => parseAlbumInfo(url, line)!
  const rows = [
    info('u1', 'Album - Deru (Back Room Edition)\t1\tFarsi'),
    info('u2', 'Album - 1979: Remixed\t6\tDeRu'),
    info('u3', 'Album - 1979\t9\tDeRu'),
    info('u4', 'Album - 1979 (2020 Remaster)\t9\tDeRu - Topic'),
    info('u5', 'Album - Doolittle\t15\tPixiesOfficial'),
    info('u6', 'Album - Doolittle (Deluxe Edition)\t30\tThe Pixies - Topic'),
  ]
  expect(albumChoices(rows).map(r => r.url)).toEqual(['u2', 'u3', 'u5'])
  expect(albumBase('Surfer Rosa - 2007 Remaster')).toBe('surfer rosa')
  expect(albumChoices([rows[0]!]).map(r => r.url)).toEqual(['u1'])  // only singles: kept rather than nothing
})

test('a name YouTube finds nothing for is looked up on YouTube Music', async ($, on) => {
  const asked: string[] = []
  on('command.register', ($, e) => ({ value: { command: e.name } }) as never)
  on('process.run', ($, e) => {
    const a = [...(e as { argv: string[] }).argv]
    asked.push(a.at(-1) ?? '')
    // ytsearch8:bxnwxghxrn on 05/12: no result at all, exit 0.
    const stdout = (a.at(-1) ?? '').startsWith('https://music.youtube.com/') ? 'AbCdEfGhIjK\tC:\\\\AR?A_M4TH\tNA\n' : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  on('clock.now', () => ({ value: 1_000_000 }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  memoryStore(on)
  const r = await $.command.run(music('find bxnwxghxrn'))
  expect(asked).toEqual(['ytsearch8:bxnwxghxrn', 'https://music.youtube.com/search?q=bxnwxghxrn#songs'])
  expect(r.text).toContain('1. C:\\\\AR?A_M4TH')
})
