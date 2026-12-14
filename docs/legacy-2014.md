# DAS Legacy Loot & Trade 0.28.0

Local conversion candidate, 14 December 2026. See README for installation. The original package ID preserves existing flags and settings. No existing compendium, table, character or campaign conversion is required. Existing tables and authored activities retain their own data.

## Rules and boundaries

- The module requires active Legacy Core and dnd5e Legacy rules. Modern worlds and Midi-QOL are excluded. Core remains responsible for spending action and bonus action budgets.
- The default policy charges Use an Object once per source and turn for a body or chest. Free and closed settings remain available. Simple ground pickups and levers share a free interaction within Loot. Core has no shared free interaction counter for other modules. Fast Hands can cover an eligible action once the regular action is spent. GM overrides remain available.
- Legacy ability checks, tool checks and traps use native 2014 data. GMs should supply appropriate trap activities. The built-in test fixture is an original utility activity.
- CR determines individual coins and hoard coins. Valuables, magic item mixes and container tables are original optional distributions using the 2014 SRD. The module preserves configured prices, merchant overrides and existing tables. XP uses the [2014 encounter thresholds](https://www.dndbeyond.com/sources/dnd/basic-rules-2014/building-combat-encounters) for each recipient.
- Animate Dead uses the Legacy monster pack, target size, range and raising limits. The GM still tracks the 24-hour control and renewal period and verifies that Finger of Death killed its target. Actor ownership grants token access and does not establish continuing spell control.

## Verification

Foundry 14.370 and dnd5e 6.1.2 in a fresh loopback world. Foundry Setup installed the published Legacy Core 0.304.0 and Combat UI 0.45.0. Only these two packages and Loot were enabled. No production or hosted testing.

- 563 tests in 52 files passed with no skips. ESLint clean.
- 213 assertions across 21 Foundry scenarios passed after correcting the test harness to wait for dialogs. Included hidden doors, traps, mechanisms, containers, trade, theft, gifts, thrown items, necromancy and rollback. Reran the eight necromancy checks after fixing a queued status update on a removed token. No further missing-token socket error appeared.
- Separate GM and player clients agreed on a 10 gp purchase and rejected a closed-shop sale. With a second player, declining a 3 gp gift left balances unchanged. Accepting changed 90/20 to 87/23 on all three clients.
- With 80 ms simulated round-trip latency, concurrent searches revealed a missing scene identifier in Foundry combatants. After fixing the lookup and serializing payment with the transfer, the first search spent the action, the other offered an override and cancellation preserved the remaining stock. Fast Hands then spent the bonus action. Client quantities agreed.
- All 45 table IDs, seven pocket IDs and the two undead profiles resolved. Creating seven tables twice produced no duplicates. All 75 item links resolved without revised items. Level 1, 5 and 10 recipients together yielded 875/1750/2725/4000 XP for Easy through Deadly. The three GM utility macros were indexed.
