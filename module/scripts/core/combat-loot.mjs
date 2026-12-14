/**
 * Looting during a combat (user's decision, 2026-12-06, after Ceddy's report « cannot pick up items during combat »). Pure rules.
 *
 * World setting `combatLoot`:
 *  - `off`: as before 0.25.0 — corpses, chests and ground piles are closed while a combat runs;
 *  - `free`: they open in combat, taking costs nothing;
 *  - `action` (default): they open in combat; **taking** from a corpse or a chest uses the 2014 Use an Object action by Loot policy (rummaging
 *    through a body or a chest is more than the one free object interaction of the turn), spent through the Core's turn budget
 *    (`api.objectInteractions`), once per turn and per source. The first ground pickup or simple lever interaction is free (« pick up a dropped axe » is
 *    the free object interaction). Looking (opening the window) is always free. A character who is not in the combat pays nothing.
 *
 * Trading with a merchant and pickpocketing stay out of combat, whatever this setting says.
 */

/** The values of the world setting `combatLoot`. */
export const COMBAT_LOOT = Object.freeze(["off", "free", "action"]);

/** The setting's value, made safe: an unknown value is the default (`action`). */
export const combatLootMode = value => (COMBAT_LOOT.includes(value) ? value : "action");

/** Source kinds that open during a combat when the setting allows it: corpses and containers (chests, ground piles). */
export const COMBAT_LOOT_KINDS = Object.freeze(["corpse", "container"]);

/** May a source of this kind be searched while a combat runs? */
export function lootableInCombat(mode, kind) {
  return (combatLootMode(mode) !== "off") && COMBAT_LOOT_KINDS.includes(kind);
}

/**
 * What taking from a source costs in combat: an action, a simple interaction, or null (free).
 * @param {{ mode: string, kind: string, pile?: boolean, fighting?: boolean }} what
 *   `pile`: the container is a ground pile; `fighting`: the looter is a combatant of the running combat.
 */
export function takeCost({ mode, kind, pile=false, fighting=false }={}) {
  if ( !fighting || (combatLootMode(mode) !== "action") ) return null;
  if ( kind === "corpse" ) return "action";
  if ( kind === "container" ) return pile ? "interaction" : "action";
  return null;
}

/** The key of « this character already paid for this source this turn » (combat, round, turn, actor, source). */
export function paidKey(combat, actorId, sourceUuid, extra=0) {
  if ( !combat || !actorId || !sourceUuid ) return null;
  // Initiative edits may move the same combatant to another index in the same turn.
  const position = combat.combatant?.id ?? combat.turn ?? 0;
  return `${combat.id}:${combat.round ?? 0}:${position}${extra ? "+" + extra : ""}:${actorId}:${sourceUuid}`;
}

/**
 * Is this corpse reserved for the GM's end-of-combat loot while the combat runs? Only when that feature is on, for a creature no player
 * owns that takes part in a started combat; never once a player forced it open (`released`).
 */
export function reservedInCombat({ endLootOn=false, inStartedCombat=false, playerOwned=false, released=false }={}) {
  return !!endLootOn && !!inStartedCombat && !playerOwned && !released;
}

/** In v14 a combatant may inherit its scene without storing sceneId. */
export function includesToken(combat, token) {
  const sceneId = token?.parent?.id;
  if ( !sceneId || !token.id ) return false;
  return combat.combatants.some(cb => cb.tokenId === token.id
    && (cb.sceneId ?? cb.token?.parent?.id ?? combat.scene?.id) === sceneId);
}
