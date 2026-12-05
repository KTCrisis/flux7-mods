// jukebox7's choices as cliamp playlists: pure strings, like vlc.ts.
//
// cliamp keeps its playlists as TOML files, one per playlist, in
// ~/.config/cliamp/playlists/<name>.toml, a [[track]] table per entry. Its CLI
// refuses URLs, but a YouTube URL written in the file plays (cliamp resolves
// it). So each genre gets a playlist that grows with what jukebox7 plays on
// it, and the favorites one is written whole when a ★ changes. Hosts without
// cliamp (void) skip it: every script starts by looking for the binary.
export type Entry = { id: string; title: string }

export const PLAYLIST_PREFIX = 'jukebox7 - '
export const PLAYLIST_MAX = 300
const DIR = '"\${XDG_CONFIG_HOME:-$HOME/.config}/cliamp/playlists"'

export const playlistName = (genre: string | null): string => `${PLAYLIST_PREFIX}${genre ?? 'requests'}`
export const youtubeUrl = (id: string): string => `https://www.youtube.com/watch?v=${id}`

// TOML basic string: backslash and quote escaped, control characters dropped.
const tomlString = (s: string): string => `"${s.replace(/[\u0000-\u001f]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

// "Artist - Title" (jukebox7's own form) splits into cliamp's two fields.
export const trackToml = (e: Entry): string => {
  const at = e.title.indexOf(' - ')
  const artist = at > 0 ? e.title.slice(0, at) : ''
  const title = at > 0 ? e.title.slice(at + 3) : e.title
  return `[[track]]\npath = ${tomlString(youtubeUrl(e.id))}\ntitle = ${tomlString(title)}\n${artist === '' ? '' : `artist = ${tomlString(artist)}\n`}`
}

export const playlistToml = (entries: Entry[]): string => entries.map(trackToml).join('\n')

// Appends one song unless the playlist holds it already; past PLAYLIST_MAX
// entries the oldest ones go. $1 the playlist name, $2 the id, $3 the entry.
export const appendArgv = (genre: string | null, e: Entry): string[] => [
  'sh',
  '-c',
  `command -v cliamp >/dev/null 2>&1 || exit 0; D=${DIR}; mkdir -p "$D"; F="$D/$1.toml"; ` +
    `grep -qF "watch?v=$2\\"" "$F" 2>/dev/null && exit 0; ` +
    `{ [ -s "$F" ] && printf "\\n"; printf %s "$3"; } >> "$F"; ` +
    `n=$(grep -c "^\\[\\[track\\]\\]" "$F"); if [ "$n" -gt ${PLAYLIST_MAX} ]; then ` +
    `awk -v drop=$((n - ${PLAYLIST_MAX})) "/^\\[\\[track\\]\\]/ { k++ } k > drop" "$F" > "$F.part" && mv "$F.part" "$F"; fi; true`,
  'jukebox7-cliamp',
  playlistName(genre),
  e.id,
  trackToml(e),
]

// Writes a whole playlist (the favorites), or removes it when empty.
export const writeArgv = (name: string, entries: Entry[]): string[] => [
  'sh',
  '-c',
  `command -v cliamp >/dev/null 2>&1 || exit 0; D=${DIR}; mkdir -p "$D"; F="$D/$1.toml"; ` +
    `if [ -z "$2" ]; then rm -f "$F"; else printf %s "$2" > "$F.part" && mv "$F.part" "$F"; fi; true`,
  'jukebox7-cliamp',
  `${PLAYLIST_PREFIX}${name}`,
  playlistToml(entries),
]
