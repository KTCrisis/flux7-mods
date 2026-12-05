// jukebox7's VLC: pure strings, kept out of register.tsx so they can be run
// for real outside the engine (the plugin tests mock every process).
import { REMOTE } from './remote'

// Audio only, no window, through one VLC that stays up for the session and
// plays files, not a stream. Under WSL it is the VLC on the Windows side
// (WSLg's PulseAudio stalls after a sleep; VLC takes no focus); on a Linux
// host, the `vlc` on the PATH (vlc-cli with its lua plugin, for the HTTP
// interface). The host is told apart in the shell, by whether vlc.exe is
// there: a module has no way to look before it builds its strings.
//
// A song is first downloaded into a cache, then played from the file. The
// earlier pipe (yt-dlp | vlc.exe -) started a VLC per song, left ghosts that
// held the port, could not seek, and lost the song after a long pause: VLC
// stopped reading, yt-dlp blocked, YouTube dropped the connection. A file
// pauses as long as it likes and starts again instantly.
//
// The song's process (setsid: a group of its own, whose life is the song's,
// as the poll expects) fetches the file, wakes VLC if it does not answer,
// has it play the file, then watches its status every second and ends when
// VLC stops or another song took the player. The id arrives as $1, checked
// against /^[\w-]{11}$/ before. No single quote: the script runs inside one.
export const VLC = '/mnt/c/Program Files/VideoLAN/VLC/vlc.exe'
export const TAG = '--meta-title=jukebox7'
// VLC's HTTP interface, bound to the host's loopback. Under WSL that is
// Windows' loopback: WSL reaches it directly with networkingMode=mirrored;
// curl.exe, run on the Windows side, is the fallback otherwise. The password
// only satisfies VLC, which refuses the interface without one.
export const HTTP_PORT = 18797
export const HTTP_PASSWORD = 'jukebox7'
const HTTP = `--extraintf http --http-host 127.0.0.1 --http-port ${HTTP_PORT} --http-password ${HTTP_PASSWORD}`
export const CURL = '/mnt/c/Windows/System32/curl.exe'
export const STATUS_URL = `http://127.0.0.1:${HTTP_PORT}/requests/status.json`
// One curl for both hosts, for the commands register.tsx sends on its own:
// curl.exe ($0) where it exists, with Windows' NUL; plain curl and /dev/null
// on a Linux host, where `-o NUL` would leave a file of that name behind.
export const curlArgv = (args: string[]): string[] => ['sh', '-c', 'c="$0"; o=NUL; [ -x "$c" ] || { c=curl; o=/dev/null; }; exec "$c" -o "$o" "$@"', CURL, ...args]
// --no-loop and --no-repeat: VLC keeps "loop" from its saved preferences, and
// a looping song never reaches the stopped state that ends it. $V is the
// player and $Q its --dummy-quiet, which only the Windows build knows (it
// hides the console window; the Linux one refuses to start with it).
const HOST = `V="${VLC}"; Q=--dummy-quiet; [ -x "$V" ] || { V=vlc; Q=; }; `
const VLC_UP = `"$V" --intf dummy $Q --no-video -q --no-loop --no-repeat ${TAG} ${HTTP}`
// The cache holds what was played, newest kept, up to CACHE_BYTES.
const CACHE = '"\${XDG_CACHE_HOME:-$HOME/.cache}/jukebox7/songs"'
export const CACHE_BYTES = 1024 * 1024 * 1024
// cliamp, when it is open on this host, plays instead of VLC: the song shows
// in its window, with its visualizer and the desktop theme's colours. It is
// asked through its v2 API (url.load plays the cached file), and watched every
// second through runtime.status: the song ends when cliamp stops, or when the
// track it plays is no longer this file (another song, or a hand on cliamp).
// Which player took the song is written to PLAYER, so pause, volume and stop
// reach the same one. Nothing to configure: void, without cliamp, keeps VLC.
export const PLAYER = '"\${XDG_CACHE_HOME:-$HOME/.cache}/jukebox7/player"'
// A hand on cliamp (another track played from its window) ends the song with
// its id written here: the poll then steps back instead of starting the next.
export const HANDOFF = '"\${XDG_CACHE_HOME:-$HOME/.cache}/jukebox7/handoff"'
export const handoffArgv = (): string[] => ['sh', '-c', `H=${HANDOFF}; [ -f "$H" ] && cat "$H" && rm -f "$H"; true`]
// Title and artist for cliamp, as JSON members ("Artist - Title" is the
// jukebox's own form), handed to the song's process in JB_META.
export const metaJson = (id: string, title = ''): string => {
  const at = title.indexOf(' - ')
  const t = title === '' ? id : at > 0 ? title.slice(at + 3) : title
  const a = at > 0 ? title.slice(0, at) : ''
  return `"title": ${JSON.stringify(t)}, "artist": ${JSON.stringify(a)}`
}
export const CLIAMP_UP = 'command -v cliamp >/dev/null 2>&1 && cliamp status >/dev/null 2>&1'
const CLIAMP_PLAY =
  `rm -f ${HANDOFF}; if ${CLIAMP_UP}; then printf cliamp > ${PLAYER}; ` +
  `cliamp remote call --wait track.play --params "{\\"track\\": {\\"path\\": \\"$f\\", $JB_META}}" >/dev/null || exit 1; ` +
  `cs() { cliamp remote call --wait runtime.status 2>/dev/null; }; ` +
  `cst() { printf %s "$1" | grep -o "\\"state\\":\\"[a-z]*\\"" | head -1 | cut -d: -f2 | tr -d "\\""; }; ` +
  `cur() { printf %s "$1" | grep -o "\\"track\\":{[^}]*}" | head -1 | grep -qF "\\"path\\":\\"$f\\""; }; ` +
  `i=0; until s=$(cs); [ "$(cst "$s")" = playing ] && cur "$s"; do i=$((i+1)); [ $i -gt 40 ] && exit 1; sleep 0.25; done; ` +
  `trap exit TERM; ` +
  `while sleep 1; do s=$(cs) || exit; t=$(cst "$s"); [ -z "$t" ] && exit; [ "$t" = stopped ] && exit; cur "$s" || { printf %s "$1" > ${HANDOFF}; exit; }; done; fi; ` +
  `printf vlc > ${PLAYER}; `
// A file is named to VLC as its own host sees it: a Windows path under WSL,
// the path itself on Linux (the cache holds YouTube ids: no space to encode).
const PLAY =
  HOST +
  `C=${CACHE}; mkdir -p "$C"; ` +
  `j() { curl -s -u :${HTTP_PASSWORD} --max-time 2 "$@" || "${CURL}" -s -u :${HTTP_PASSWORD} --max-time 2 "$@" 2>/dev/null; }; ` +
  `song() { ls "$C/$1".* 2>/dev/null | grep -v "[.]part$" | head -1; }; ` +
  `f=$(song "$1"); if [ -z "$f" ]; then yt-dlp -q --no-warnings -f bestaudio -o "$C/%(id)s.%(ext)s" "https://www.youtube.com/watch?v=$1" || exit 1; f=$(song "$1"); [ -n "$f" ] || exit 1; fi; ` +
  `touch "$f"; ` +
  `( while [ "$(du -sb "$C" | cut -f1)" -gt ${CACHE_BYTES} ]; do o=$(ls -tr "$C" | head -1); [ "$C/$o" = "$f" ] && break; rm -f "$C/$o"; done ) & ` +
  CLIAMP_PLAY +
  `j -o /dev/null "${STATUS_URL}" || { setsid ${VLC_UP} </dev/null >/dev/null 2>&1 & i=0; until j -o /dev/null "${STATUS_URL}"; do i=$((i+1)); [ $i -gt 40 ] && exit 1; sleep 0.25; done; }; ` +
  `j -o /dev/null -G --data command=in_play --data-urlencode "input=$(wslpath -w "$f" 2>/dev/null || printf %s "$f")" "${STATUS_URL}" || exit 1; ` +
  `st() { j "${STATUS_URL}" | grep -o "\\"$1\\":[^,}]*" | head -1 | cut -d: -f2 | tr -d "\\" "; }; ` +
  `i=0; until [ "$(st state)" = playing ]; do i=$((i+1)); [ $i -gt 40 ] && exit 1; sleep 0.25; done; ` +
  `id=$(st currentplid); trap exit TERM; ` +
  `while sleep 1; do s=$(st state); [ -z "$s" ] && exit; [ "$s" = stopped ] && exit; [ "$(st currentplid)" != "$id" ] && exit; done`
const PIPE = `${REMOTE}${PLAY}`
// The id stays the last argument; the title travels before it, as JSON for cliamp.
export const startArgv = (id: string, title = ''): string[] => [
  'bash',
  '-c',
  `JB_META="$1" setsid bash -c '${PIPE}' _ "$2" </dev/null >/dev/null 2>&1 & echo $!`,
  '_',
  metaJson(id, title),
  id,
]
// A control goes to the player that took the song: cliamp's command (a shell
// string, with no single quote) when PLAYER says cliamp and it still answers,
// otherwise the VLC argv that follows, as before.
export const viaPlayer = (cliampCmd: string, vlcArgv: string[]): string[] => [
  'sh',
  '-c',
  `P=${PLAYER}; if [ "$(cat "$P" 2>/dev/null)" = cliamp ] && ${CLIAMP_UP}; then ${cliampCmd}; exit 0; fi; exec "$@"`,
  '_',
  ...vlcArgv,
]
// VLC's percent (0-125) as cliamp's decibels: 100 % is 0 dB, silence floors at -60.
export const percentToDb = (percent: number): number =>
  percent <= 0 ? -60 : Math.max(-60, Math.min(6, Math.round(20 * Math.log10(percent / 100) * 10) / 10))

// A song ends with pl_stop: the one VLC stays up for the next. Sent from
// here, or by curl.exe where WSL does not reach Windows' loopback.
const STOP_VLC = [
  'sh',
  '-c',
  `curl -s -o /dev/null -u :${HTTP_PASSWORD} --max-time 2 "${STATUS_URL}?command=pl_stop" || "${CURL}" -s -o NUL -u :${HTTP_PASSWORD} --max-time 2 "${STATUS_URL}?command=pl_stop" 2>/dev/null; true`,
]
// The session's end takes VLC down: every process listening on the port,
// found by netstat (a VLC started from WSL shows no command line to match
// a tag on, and an older one may still hold the port beside it). On a Linux
// host the same search is ss's, and the process is ended by its pid.
const NETSTAT = '/mnt/c/Windows/System32/netstat.exe'
const TASKKILL = '/mnt/c/Windows/System32/taskkill.exe'
const KILL_VLC = [
  'sh',
  '-c',
  `if [ -x "${NETSTAT}" ]; then ` +
    `for p in $("${NETSTAT}" -ano | tr -d "\\r" | awk "/127.0.0.1:${HTTP_PORT} .*LISTENING/ {print \\$NF}" | sort -u); do "${TASKKILL}" /PID "$p" /F >/dev/null 2>&1; done; ` +
    `else for p in $(ss -ltnpH "sport = :${HTTP_PORT}" 2>/dev/null | grep -o "pid=[0-9]*" | cut -d= -f2 | sort -u); do kill "$p" 2>/dev/null; done; fi; true`,
]
// With cliamp, the end of a song or of the session only stops its playback:
// cliamp is the user's own window, never killed.
export const stopVlcArgv = viaPlayer('cliamp stop >/dev/null 2>&1', STOP_VLC)
export const killVlcArgv = viaPlayer('cliamp stop >/dev/null 2>&1', KILL_VLC)
