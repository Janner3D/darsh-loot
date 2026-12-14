# DAS Legacy Loot & Trade (2014)

Release 0.29.0 based on [Darshyne's Loot & Trade](https://github.com/Darshyne/darsh-loot). This fork uses the original module ID to preserve your existing settings and references. See [edition details and test notes](docs/legacy-2014.md).

Part of **Darshyne's Automation Suite (DAS)**. Loot and trade for **Foundry VTT V14** and **dnd5e 6.x**. Its windows wear the dnd5e system's own look and follow
each user's light or dark theme. It brings:

- **lootable corpses**, in combat too (taking from a body or a chest costs the Use an Object action by default, a world setting), with treasure rolled on the first search according to the creature's 2014 CR band;
- **containers**: a "Container" region behavior, contents rolled from a table or from a treasure hoard by CR
  band, locks (key, thieves' tools or GM), hover cursor;
- **traps**: a "DAS · Trap" region behavior set on the trap's **effect area**, which names its **trigger** (a pressure
  plate elsewhere, or the area itself) and its **source** (a region or a tile: the holes in the wall), both picked on
  the map; and **trapped containers and doors** (set in the container's behavior or the door's wall configuration)
  that go off when opened and / or when picking the lock fails, on whoever opens them or on a remote effect area. The
  trap actor's activity is resolved by the engine. Trigger and source are each
  hidden until found (passive Perception, in line of sight, or "Search the surroundings"), with their own DC; a found
  trigger is drawn in red and avoided by the engine's pathfinding, a found source in red with the effect area in
  orange; either can be disarmed with thieves' tools. A trap can also be an **actor**: NPCs of
  creature type "Trap" or any NPC ticked as a trap on its token. Its placed token is the trap, hidden until found and
  ignored by the engine as a creature; it goes off when a creature walks onto its squares (or onto a trigger picked
  elsewhere), so traps can be kept in a compendium, listed next to monsters and treasure, and dropped from a journal. A minimum creature size sets them off (Small by default: a rat
  walks over the plate). **Advanced trap mode** (world setting, on by default): out of combat, a trap pauses the game
  and starts a combat (player characters Surprised if nobody had spotted it), acting at its own initiative (20 by
  default) through the engine's initiative events; in combat, nothing is rerolled. When it strikes, the GM gives each
  creature in the area Advantage or Disadvantage according to how it was played, then launches it. Traps rearm never,
  by hand or after a delay in world time. A "DAS · Trap" can also go off **on click** instead of (or as well as) when a
  token steps in: a trapped lever or button, which stays visible while its trap is hidden;
- **mechanisms**: a "DAS · Mechanism" region behavior for levers, buttons and pressure plates — on click (hand cursor,
  within reach) or when a token steps in, the active GM performs its actions: open, close, lock or unlock a door, turn a
  light on or off, show or hide a tile, play a sound, set off a trap, run a macro. As a toggle, each use reverses the
  previous one, and the lever's tile can change image with its position. Hovering over anything you can interact with
  lightly highlights it, and every action is heard by the whole table;
- **items dropped on the ground** (drag an item from a sheet onto the map), with a throw animation and sounds;
- **sharing and giving**: "Share" splits the coins of a corpse, a container or a ground pile between the party's
  characters (the dnd5e primary party, or the player characters on the scene; a setting leaves absent characters out,
  another decides who keeps the coins that do not divide); a click on a stack in the search window takes only part of
  it; an item or coins dragged onto another character's token are handed over at once (a setting asks the receiver
  first, or turns giving off); coins dragged from the sheet onto the map are dropped on the ground. When a character is too far away, the player is
  told why and may do it anyway: the GM is then informed;
- **pickpocketing** (right-click an NPC → "Pickpocket", with your character selected; Sleight of Hand against Perception),
  stolen items are flagged; a setting turns it off or asks for the GM's approval, and the GM's NPCs can steal from characters too
  (hidden roll, secret success, failure seen by the whole table);
- **necromancy**: a dead humanoid becomes a controlled skeleton or zombie;
- **merchants**: barter window, restocking, shops without a token; a macro converts Item Piles merchants;
- **XP** (off by default: a setting switches it on): at the end of a combat the GM's "XP" window lists the hostile creatures overcome and the characters who
  fought, and gives the XP through dnd5e's own award (equal shares as in the DMG, or the same progression for everyone, or a
  coefficient per character; what does not divide goes to the primary party's XP pool). A setting gives it automatically, at
  each creature defeated, or only when the GM opens the window (tokens toolbar — a setting hides it —, Group sheet, right-click on a
  character, macro).
  A bonus for a noncombat challenge or a milestone uses the 2014 encounter thresholds. Everyone sees "+XP" over the characters.
  Silent when dnd5e levels up without XP.

## Installation

1. Back up your world. Use Foundry 14, dnd5e 6.x and [DAS Legacy Core](https://github.com/Janner3D/dnd5e-combat/releases/latest/download/module.json) 0.305.0. Select Legacy rules and disable Midi-QOL, Item Piles and its dnd5e add-on. [Legacy Combat UI](https://github.com/Janner3D/darsh-dnd-ui/releases/latest/download/module.json) is optional.
2. In Foundry Setup, choose Add-on Modules, then Install Module. Paste the [Loot & Trade manifest](https://github.com/Janner3D/darsh-loot/releases/latest/download/module.json).

```
https://github.com/Janner3D/darsh-loot/releases/latest/download/module.json
```

3. Start the world and enable Loot & Trade alongside Legacy Core. For manual installation, extract the release ZIP into an empty `Data/modules/darsh-loot` folder while Foundry is stopped.

From source, run `npm ci` and `npm run packs` before copying the contents of `module/`. Set DAS_CORE to the matching Legacy Core checkout and run `npm test` and `npm run lint`.

## Translations

The module ships in **English**, **French**, **Brazilian Portuguese** (pt-BR translation by Henrique, [@henriquebot](https://github.com/henriquebot)), **Italian**, and **Simplified Chinese** (cn). Any key missing from a translation falls back to English. To add a language:

1. copy `module/lang/en.json` to `module/lang/<code>.json` (e.g. `de.json`) and translate the values — keep the keys
   and the `{placeholders}` as they are;
2. add an entry to `languages` in `module/module.json`, e.g.
   `{ "lang": "de", "name": "Deutsch", "path": "lang/de.json" }`.

Missing keys fall back to English. `npm test` checks that the English and French files have the same keys and that
every key used by the code exists.

## License

Code under the MIT license (see `LICENSE`).

This work includes material from the System Reference Document 5.2 ("SRD 5.2") by Wizards of the Coast LLC,
available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0
International License, available at https://creativecommons.org/licenses/by/4.0/legalcode. This module is not
affiliated with, nor endorsed by, Wizards of the Coast.

## Treasure sources and turn costs

Core 0.305.0 shares the 2014 object interaction across Loot, doors and Combat UI equipment sets. The GM can configure additional item compendiums and opt into equivalent treasure. See the [setup and integration guide](docs/legacy-2014.md).

## Cross-module regression tests

[View GitHub Actions runs](https://github.com/Janner3D/darsh-loot/actions/workflows/tests.yml?query=branch%3Acodex%2F2014-rules)

Every push to `codex/2014-rules` and every pull request using this workflow runs the Core, Combat UI, Loot & Trade, Shadows & Ambience, Animations and Homebrew suites on Ubuntu with Node 22. The triggering repository uses the event commit (the proposed merge for a pull request). The other five repositories use their latest `codex/2014-rules` commits. Check the run summary for the six exact revisions.

To repeat the checks manually, select **Tests** in GitHub Actions, choose **Run workflow** and select **codex/2014-rules**. From GitHub CLI use `gh workflow run tests.yml --repo Janner3D/darsh-loot --ref codex/2014-rules`.

The runner installs locked dependencies, runs Vitest and ESLint in each repository, checks Core's generated reference and tests the companion contracts against that checkout. Release testing still needs an isolated Foundry installation for multiplayer, licensed content and the installed dnd5e stylesheet. This workflow has read-only repository access and does not publish releases.
