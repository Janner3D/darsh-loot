# DAS Legacy Loot & Trade 0.29.0

Release, 14 December 2026. See README for installation. The original package ID preserves existing flags and settings. No existing compendium, table, character or campaign conversion is required. Existing tables and authored activities retain their own data.

## Rules and boundaries

- The module requires active Legacy Core and dnd5e Legacy rules. Modern worlds and Midi-QOL are excluded. Core remains responsible for spending action and bonus action budgets.
- The default policy charges Use an Object once per source and turn for a body or chest. Free and closed settings remain available. Ground pickups and simple levers share the free interaction with Core key use, attributed manual door clicks and numbered Combat UI equipment changes. Fast Hands can cover an eligible action after the regular action is spent. The active GM records the turn in combat flags, including consecutive extra turns.
- A manual door click requires a single controlled, owned token in reach on its turn. Scripted changes, ambiguous clicks and temporary equipment are intentionally excluded. Observers account for changes after they succeed. When no action remains the GM receives a warning and the external change stays in place.
- Other modules should use `game.modules.get("dnd5e-combat").api.objectInteractions`. The Loot API forwards to Core for backward compatibility. Await `preview(token)` for an estimate and `spend(token)` before the operation. Proceed only on `result?.ok`. Never double-charge an observed gesture. The GM can use `reset(token)` to restore only the free interaction.
- Legacy ability checks, tools and traps use native 2014 data. The GM supplies the trap activity. XP uses the [2014 encounter thresholds](https://www.dndbeyond.com/sources/dnd/basic-rules-2014/building-combat-encounters) for each recipient.

## Undead

Select valid humanoid remains and cast [Animate Dead](https://roll20.net/compendium/dnd5e/Animate%20Dead). To renew control before expiry, target the controlled undead and use the native Reassert Control activity. The GM client tracks 24 hours of world time. Only ownership granted by the spell is withdrawn at expiry. The creature remains in play. GM HUD creations and existing records without a spell deadline are left alone.

[Finger of Death](https://roll20.net/compendium/dnd5e/Spells%3AFinger%20of%20Death/) requires a matching Core damage record and confirmation of death on the same humanoid NPC. The zombie rises on the caster's next turn and has no Animate Dead expiry. Undo or revival before then cancels the pending conversion. Combat flags preserve scheduled deaths across reloads. Outside combat allow six seconds of world time with the GM connected. The out-of-combat queue is in memory. Player characters are never automatically replaced.

## Treasure

The four 2014 CR bands use percentile hoard rolls and magic tables A through I. The [2014 hoard reference](https://www.rollfortwo.com/tools/loot-hoard-generator/) explains the rolls. The older theme preference does not change them. Existing merchant prices and overrides are preserved.

The built-in SRD provides entries for 829 of 900 percentile positions. These positions have different frequencies in play. For a complete library, link your own d100 RollTables using the behavior flag `flags.darsh-loot.magicTables` with a mapping such as `{"A":"RollTable.<id>"}`. Alternatively set `flags.darsh-loot.magicTable` to a single letter on a world RollTable. Use one item document link per range. A matching custom item takes priority. Without a match the automatic search below applies. Unresolved rolls remain on the behavior in `flags.darsh-loot.pendingMagic` and a whisper tells the GMs which results to supply. They are never silently rerolled.

### Automatic treasure search

After custom tables, Loot checks recognized official legacy packs, the 2014 SRD and then the GM's configured Item packs in order. Enter comma-separated collection IDs in the world setting `treasurePacks`, for example `world.treasure, my-module.items`. Use trusted packs. Explicit 2024 sources are excluded, but unmarked custom content can match by name. The 71 positions without bundled SRD results still require a source for exact matches.

The optional `treasureEquivalent` setting allows a substitute of the same rarity and category when an exact single item is unavailable. It defaults to off. Unresolved rolls go privately to the GM.

## Upgrade checks for 0.29.0

An isolated GM and player upgraded from Core 0.304.0 and Loot 0.28.0 alongside Combat UI 0.45.0. The free interaction stayed spent across the upgrade. Native Item packs exercised mixed editions and substitutions. Official publisher metadata was simulated without commercial content.

## Earlier 0.28.0 checks


Foundry 14.370 and dnd5e 6.1.2 in a fresh loopback world. Foundry Setup installed the published Legacy Core 0.304.0 and Combat UI 0.45.0. Only these two packages and Loot were enabled. No production or hosted testing.

- 570 tests in 53 files passed with no skips. ESLint clean.
- 213 assertions across 21 Foundry scenarios passed after correcting the test harness to wait for dialogs. Included hidden doors, traps, mechanisms, containers, trade, theft, gifts, thrown items, necromancy and rollback. Reran the eight necromancy checks after fixing a queued status update on a removed token. No further missing-token socket error appeared.
- Separate GM and player clients agreed on a 10 gp purchase and rejected a closed-shop sale. With a second player, declining a 3 gp gift left balances unchanged. Accepting changed 90/20 to 87/23 on all three clients.
- With 80 ms simulated round-trip latency, concurrent searches revealed a missing scene identifier in Foundry combatants. After fixing the lookup and serializing payment with the transfer, the first search spent the action, the other offered an override and cancellation preserved the remaining stock. Fast Hands then spent the bonus action. Client quantities agreed.
- All 45 table IDs, seven pocket IDs and the two undead profiles resolved. Creating seven tables twice produced no duplicates. All 75 item links resolved without revised items. Level 1, 5 and 10 recipients together yielded 875/1750/2725/4000 XP for Easy through Deadly. The three GM utility macros were indexed.

### Release checks

- Both clients saw Animate Dead renewal move the deadline. The player retained ownership one second before expiry and lost it at expiry. The undead stayed in the world.
- An actual Finger of Death cast reduced a humanoid NPC to zero before the Dead status arrived. The GM waited for confirmation, left the body through the intervening turn and replaced it on the caster's turn. A surviving target scheduled nothing.
- A player door click consumed the free interaction. Changing numbered equipment sets in Combat UI then spent the standard action. The shared API passed spend, refusal and GM reset checks.
- Verified all 578 referenced SRD magic item IDs against dnd5e 6.1.2. Generated a native chest in each CR band and verified reopening did not roll twice.
