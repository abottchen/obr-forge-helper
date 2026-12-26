# OBR Forge Helper

An Owlbear Rodeo extension that makes entering initiative in
[Forge](https://extensions.owlbear.rodeo/) painless: every combatant gets a row
with an editable bonus, an advantage toggle, and one Roll button. Rolls run on
real 3D dice through [dicex](https://github.com/abottchen/dicex), and the result
is written straight into Forge's own initiative list. A combatant's own
initiative badge is also editable directly — click it, type a number, and
press Enter to write it straight to Forge without rolling.

## Install

Add this manifest URL as a custom extension in Owlbear Rodeo:

```
https://abottchen.github.io/obr-forge-helper/manifest.json
```

Requires the **dicex** extension (build `68e1254` or later) installed in the
same room.

## How it works

```mermaid
sequenceDiagram
    participant U as Popover
    participant B as Background page
    participant D as dicex
    participant F as Forge

    U->>B: internal-roll { rolls: [{ itemId, bonus, mode }] }
    B->>D: dice-plus/roll-request (LOCAL)
    D-->>D: 3D physics roll
    D->>B: {source}/roll-result
    B->>F: write com.battle-system.forge/init
    F-->>U: item change re-renders the row
```

The pipeline lives in a background page rather than the popover because dicex
opens its own tray on every roll, which unmounts whatever panel was showing.
The popover is disposable: close it mid-roll and the result still lands.

## Battle log

"Roll all unrolled" also starts a battle log, which records until initiative is
cleared in Forge. It holds the battle map (name, image URL, size and grid),
the creatures on the initiative list (including any added mid-fight), and a
timestamped entry for each move, HP change and initiative value. Positions are pixels on the original
map image. The GM gets a notification when a battle starts, ends, or pauses
because the scene changed.

The footer of the GM's panel downloads the log as JSON. **Download & clear**
also deletes the finished battles. The log is stored in the browser that
recorded it, so download it there, before clearing site data.

## Development

```bash
npm install
npm run dev
```

Then add `http://localhost:5173/manifest.dev.json` as a custom extension.

```bash
npm test          # vitest
npm run build     # tsc + vite build
```

## Known limitations

- Rolling monsters one at a time does not start a battle log; only "Roll all
  unrolled" does.
- A roll totalling zero or less is stored as `1`, because the helper reads `0` as
  "not yet rolled".
