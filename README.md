# flux7-mods

Claude Code mods: plugins of function hooks that run inside one session
(panes, bands, status line, tool-call hooks). Fleet-wide views stay in deck7;
what lives here sees a single session, from the inside, as events happen.

## How they fit together

avatar7 is the stage; the other mods are utilities that also give it
something to play. Each one does its own job alone (a pane, a toast, a
status line), and when avatar7 is loaded, what it noticed becomes a face and
a spoken line.

No mod imports another. They meet only in the session's state (`$.state`):
each writes under its own name, and whoever cares listens to the write.

| Key | Written by | Read by | Meaning |
| --- | --- | --- | --- |
| `<mod>.announce` | atelier-bell, usage-bell | avatar7 | voice my toasts, in this mood, from this event |
| `<mod>.say` | mesh7-pane, jukebox7, atlas7, net7 | avatar7 | say this now, no toast needed |
| `avatar7.avatar`, `color`, `station` | avatar7 | jukebox7, atlas7, net7 and mesh7-pane (`color`) | the persona on duty, its color, its music |
| `avatar7.isVoicing` | avatar7 | jukebox7 | a line is being heard: lower the music |

The mod gives the fact; the persona gives the voice. avatar7 picks the face
from the mood, and Haiku writes the line from the event in the persona's
manner, so a new mod writes no dialogue. Every line, from a tool call, a
toast, a `say` or a poke, goes through one queue ordered by urgency: a
refusal is heard before calm news.

Unplug any mod, avatar7 included, and the others keep working; only the
voice goes. The same rule as mesh7, at the scale of a terminal: no part
commands another, and what happens is made visible.

### The loops

```mermaid
flowchart LR
  you([you])
  claude[Claude's tool calls]
  mesh7[(mesh7)]
  studio[(flux7-studio)]
  engine[(Claude Code)]
  voice[[Haiku writes the line<br/>Piper speaks it]]

  subgraph mods [flux7-mods]
    pane[mesh7-pane]
    abell[atelier-bell]
    ubell[usage-bell]
    juke[jukebox7]
    avatar[avatar7]
  end

  claude -- tool.check, tool.call --> avatar
  mesh7 -- traces, approvals, health --> pane
  pane -- "say: deny, hold, release, down, back" --> avatar
  studio -- renders --> abell
  abell -- "announce + toast" --> avatar
  engine -- "session.measure" --> ubell
  ubell -- "announce + toast" --> avatar
  you -- "put on some ambient" --> juke
  juke -- "say: a song starts" --> avatar
  avatar -- "avatar, color, station" --> juke
  avatar -- isVoicing --> juke
  you -- "ask, answer, poke, /clear, /compact" --> avatar
  avatar -. "visits, duos" .-> avatar
  avatar -- "event + persona" --> voice
  voice -- "face, line, voice" --> you
```

Four loops close through it:

- **Governance.** A call refused by mesh7 shows in mesh7-pane, which says it;
  the face frowns and the persona names the rule. A call held for a human
  makes it wait with you, then tells the decision.
- **Music.** You ask jukebox7 for music, or press the avatar's `a`, which
  plays the persona's station; each song that starts is handed back to
  avatar7, which introduces it while jukebox7 lowers the music under the
  voice (`isVoicing`), then brings it back.
- **The session.** usage-bell watches the engine's measures (context, quotas,
  memory index) and atelier-bell the studio's renders; both reach you as the
  persona's warning or good news.
- **Conversation.** You ask the persona its opinion, answer its questions,
  poke it; between calls it lives its own story and receives other personas,
  who talk to each other.

To give a new mod a voice, see
[avatar7/README.md, Giving a mod a voice](avatar7/README.md#giving-a-mod-a-voice).

### The look

The panes share one look, jukebox7's and avatar7's. Nothing is imported: each mod repeats it.

- Black behind everything, on every row.
- What matters now sits in a round frame lit in the color of the avatar on duty (`avatar7.color`, cyan when
  avatar7 is not loaded); what runs (a list, a map, the rain) goes under it, without a frame.
- One palette, avatar7's moods: cyan `#00e5ff` (watch), red `#ff2a6d` (deny, cut, quake), amber `#ffb000`
  (error, disturbed, natural event), violet `#7a5cff` (waiting for a human), green `#3ddc84` (allowed, up),
  white `#e8fff4` (a mark that must stand out).
- Controls are plain buttons in a wrapping row, the choice not taken dimmed.

## Mods

| Mod | What it does |
| --- | --- |
| `market7` | The day's market reading in a pane, read-only: the best undervalued and promising stocks of a valuation screen, your positions, the crypto coins inside a slow trend rule or near their entry signal, Bitcoin with its cost-basis ratio, the exchange account, the shadow books and a Bitcoin tranche plan kept on a server. Reads two local screens by their `--json` output and the server by `ssh` and `cat`; never trades. `/market`, `/market refresh`, `/market off`. |
| `mesh7-pane` | mesh7 decisions live, polled from `localhost:9090` every 1.5 s: ALLOW / DENY / HUMAN per call with rule and parameters, approvals waiting for a human, emergency stop banner, status line counts, a toast on each new deny or approval request. In "this session" scope it shows the session's built-in calls and its MCP calls, whose traces carry the MCP connection's id, learned by matching a call to its trace, or the Claude session id itself in `client_session` (mesh7 after v0.22.0), which survives a daemon restart. With avatar7 loaded it says refusals, holds and the decisions that end them, read from the traces; a trace that already carries its decision (the run of an approved call, a call sup7 settled within mesh7's wait) ends the wait rather than starting one. Read-only: it never needs mesh7's admin token, since with `admin_scope: writes` loopback reads stay open. `/mesh7` opens the pane, `/mesh7 all` widens to every agent and session, `/mesh7 session` narrows back; the pane has a button for each. |
| `avatar7` | A machine face that watches tool calls and comments on them in the voice of a chosen avatar (SHODAN, HAL, GLaDOS, Ada, duck7, Pod 042, Kaneda, the Commis, Fox, the Adjutant, Morte, the PDA, Lain, a Tachikoma, Nova), framed like a comm window over a backdrop of its world; it waits with you while a human decides, answers a poke, gives its opinion on the session when asked (`/avatar-ask`), reacts to the slash commands that change the session (`/clear`, `/compact`, `/rewind`...), announces the toasts of any mod that publishes an `announce` (atelier-bell, usage-bell), and speaks the `say` of any mod (mesh7-pane, jukebox7). See [avatar7/README.md](avatar7/README.md): how it works, and how to make an avatar (portrait, bake, personality). |
| `atelier-bell` | Tells you when an atelier finishes: flux7-studio renders as toasts and a status line (`studio: rendering`, `studio: last …`), `/bell` for the state. See [atelier-bell/README.md](atelier-bell/README.md). |
| `usage-bell` | Rings when the session nears a limit: context fill (70/85/95 %), the 5 h and 7 d rate-limit windows (80/95 %), the auto-memory index the engine cuts at 200 lines or 25 kB. A status line (`ctx 62% · 5h 41% · 7d 12% · mem 145/200`), `/usage7` for the detail. See [usage-bell/README.md](usage-bell/README.md). |
| `jukebox7` | Music on demand, in plain words ("put on some ambient"): YouTube audio through a hidden VLC, no browser, no focus taken. A pane with genre buttons, each a radio of artists, and the pick of the avatar on duty. See [jukebox7/README.md](jukebox7/README.md). |
| `atlas7` | The world in a pane: a wireframe planisphere in braille dots, bright where it is day and dim where it is night (the sun's position is computed, not fetched), with the earthquakes of the day (USGS), the tropical cyclones still running (GDACS, with their wind and alert level), the natural events still open (NASA EONET) and the headlines of three press feeds (BBC, France 24, Al Jazeera). Each kind has its sign, where it is (`◉` quake, `▲` volcano, `@` cyclone, `✶` fire, `◆` ice), named in a legend under the wire; a cyclone on red alert takes the quake's red; a headline is a hollow mark on the capital of the country it names first, from a small lexicon, so to the country and no closer, and a headline that names none has no mark. The wire above the map lists the quakes and natural events; the headlines run past under it on one row, as on a market ticker, each after the name of its feed. No service, no key: six public feeds read every ten minutes while the pane is open. It opens with the session; `/atlas` opens it again, `/atlas now` reads again, `/atlas off` closes it. With avatar7 loaded it says a quake of magnitude 6.5 and over. |
| `net7` | The connection in a pane: every half minute, a few pings at four distances (the box, the ISP's first router, two public resolvers) and one small HTTPS page, and a verdict in one line that names where the trouble starts (at home, at the ISP, further). Under it, a curve of the last forty minutes and the ports this machine opens to the network. `/net` opens it (it does not open with the session), `/net speed` measures the speed against Cloudflare (on demand: it spends bandwidth), `/net lan` counts the devices of the home network (needs `nmap`; one unprivileged sweep, of a private network of a thousand addresses at most, read back from the system's neighbour table), `/net guard` makes a round of this machine and `/net guard <host>` of a server reached over SSH (a name, `user@host`, an alias of `~/.ssh/config`): who came in over SSH in thirty days and from where, how many passwords were refused, what sshd still accepts, the authorized keys, the programs whose file is gone, the units and cron files that are new; for a server, also which of eighteen usual ports answer from here. Nothing in it asks for root, so the firewall's rules are not read (the ports that answer stand for them), and a log the account cannot read (neither root nor in `adm`) is reported as unread, not as a quiet month. `/net who` gives the public address in full (the pane veils its last half), `/net off` closes it. Nothing to install but `nmap` for the device count: `ping`, `curl`, `ip`, `ss` and `ssh` do the rest. Two outside services are asked: ipinfo.io once a session for the ISP's name, Cloudflare for the page and the speed. With avatar7 loaded it says a connection that drops or comes back. |

## Loading

The commands below assume the repository is cloned in `~/flux7-mods`:

    git clone https://github.com/KTCrisis/flux7-mods ~/flux7-mods

One session, one or several mods: pass one `--plugin-dir` per mod and keep the ones you
want. All eight:

    claude \
      --plugin-dir ~/flux7-mods/avatar7 \
      --plugin-dir ~/flux7-mods/mesh7-pane \
      --plugin-dir ~/flux7-mods/atelier-bell \
      --plugin-dir ~/flux7-mods/usage-bell \
      --plugin-dir ~/flux7-mods/jukebox7 \
      --plugin-dir ~/flux7-mods/atlas7 \
      --plugin-dir ~/flux7-mods/net7 \
      --plugin-dir ~/flux7-mods/market7

A shell alias keeps a set at hand, for instance the stage and the mesh:

    alias avatar7='claude --plugin-dir ~/flux7-mods/avatar7 --plugin-dir ~/flux7-mods/mesh7-pane'

`atelier-bell` and `market7` read local services (flux7-studio; two trading screens and a
server): without them atelier-bell has nothing to ring for, and market7 lists the sources it
could not read.

Every interactive session: add the folder to `CLAUDE_CODE_PLUGIN_DIRS` in the
`env` block of `~/.claude/settings.json` (colon-separated absolute paths).
The folder is watched: saving a file reloads the mod.

When several mods open a pane at session start, the engine shows the one
opened last; the tab order follows the first opening, and reopening a pane
that is already open does not bring it forward. A mod that wants to be in
front opens its pane after `await next(e)` in `session.start`, once the
others have started, and so takes the last tab. Opening early for the first
tab and again later for the front does not work: the early open wins.

## Checking

    claude plugin validate ~/flux7-mods/avatar7
    claude plugin test ~/flux7-mods/avatar7
    npx -y -p typescript@5 tsc -p ~/flux7-mods/avatar7 --noEmit

The plugin tests mock every process; the relay's shell scripts run for real
in their own test, against a spool of their own:

    node --experimental-strip-types --test ~/flux7-mods/avatar7/tools/test_relay_shell.ts

## License

MIT, see [LICENSE](LICENSE). Character names referenced by avatar7 belong to
their owners; see the credits in [avatar7/README.md](avatar7/README.md).
