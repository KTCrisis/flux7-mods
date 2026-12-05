export type Track = { id: string; title: string; seconds: number | null }

// What plays: the search results, the one playing, and the process group of
// its yt-dlp | VLC pipeline. Kept in $.state so a reload still owns it.
export type Player = {
  tracks: Track[]
  index: number
  pgid: number | null
  isPlaying: boolean
  // The genre button behind it: next and the end of a song roll again there.
  genre: string | null
  // When the track started, pushed forward by each pause, and when the
  // current pause began (ms, $.clock.now): what the progress bar reads.
  startedAt: number | null
  pausedAt: number | null
}

// What this mod asks avatar7 to say, if avatar7 is loaded: each song as it
// starts, for the persona to introduce like a radio host; a search that found
// nothing. avatar7 hears the write; nothing here depends on it.
export type Say = { mood: 'watch' | 'error'; event: string; at: number }

// The last search asked for a pick (/music find, the pane's f, the phone):
// what was asked and the results, in YouTube's order.
// `albums`: after an "album <words>" search, each result's album page, by index.
export type Found = { query: string; tracks: Track[]; albums?: string[] }

// One model call of this mod (the intent of a prompt), for usage-bell's tally.
export type ModelUse = { model: string; input: number; output: number; cacheRead: number; at: number }

// What played, for back (⏮) and for next to walk forward again: each song
// with its list and its station; `at` is the one playing.
export type Played = { tracks: Track[]; index: number; genre: string | null; artist?: string }
export type History = { items: Played[]; at: number }

declare module 'claude-code' {
  interface PluginState {
    jukebox7: { player: Player; volume: number; say: Say; found: Found; searching: boolean; modelUse: ModelUse; history: History }
    // Read only: avatar7 owns it and says which face is on duty.
    avatar7: { avatar: string; color: string; isVoicing: boolean; station: { name: string; artists: string[] }; musicNext: number }
  }
}
