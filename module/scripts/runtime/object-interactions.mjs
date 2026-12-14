/** GM-owned object interaction budget for the 2014 turn. Foundry observers only see completed
 * changes. They never cancel, reverse or replay a neighbouring module's update. */
import { MODULE_ID, loc, log, sceneSetting } from "../shared.mjs";
import { LOCK_ATTEMPT_HOOK, engineExtraTurn } from "../adapter/engine.mjs";
import { isDoorWall, wallDistance } from "../adapter/trapped.mjs";
import { inTurn } from "../adapter/ledger.mjs";
import { paidKey } from "../core/combat-loot.mjs";
import { route } from "./router.mjs";
import { askGM, objectCost, resetInteraction, spendObject } from "./take.mjs";

const QUERY = `${MODULE_ID}.objectInteraction`;
const BAR = "darsh-dnd-ui";
const MARK = "darshLootInteraction";
const actingGM = () => game.users.activeGM?.isSelf === true;
const current = () => game.combat?.started ? game.combat.combatant?.token : null;
const turnOf = token => paidKey(game.combat, token.actor.id, "interaction", engineExtraTurn(game.combat));

async function handle({ token: uuid, op }, { user }) {
  if ( !actingGM() ) throw new Error(loc("Refus.MJSeul"));
  const token = typeof uuid === "string" ? fromUuidSync(uuid, { strict: false }) : null;
  if ( token?.documentName !== "Token" || !token.actor || !["preview", "spend", "reset"].includes(op) ) {
    throw new Error(loc("Refus.Introuvable"));
  }
  if ( !user?.isGM && (!user || op === "reset" || !token.actor.testUserPermission(user, "OWNER")) ) {
    throw new Error(loc("Refus.PasAToi"));
  }
  const turn = turnOf(token);
  return inTurn([token.actor], async () => {
    if ( !actingGM() || turn !== turnOf(token) ) return { ok: false, issue: "notYourTurn" };
    if ( op === "reset" ) await resetInteraction(token);
    const cost = objectCost(token, true);
    if ( cost.issue ) return { ok: false, issue: cost.issue };
    if ( op === "spend" ) await spendObject(cost, { queued: true });
    return { ok: true, cost: cost.spend ?? null };
  });
}

const request = (token, op) => askGM(QUERY, handle, { token: typeof token === "string" ? token : token?.document?.uuid ?? token?.uuid, op });

/**
 * Public API (0.28). Example for an integration without a native Loot or observed gesture:
 *   const api = game.modules.get("darsh-loot").api.objectInteractions;
 *   const quote = await api.preview(token);
 *   if (quote?.ok && (await api.spend(token))?.ok) await performInteraction();
 * Accepts a Token, TokenDocument or its UUID. Each spend is one interaction, even if repeated.
 * Quotes do not reserve the cost. The active GM checks ownership and recomputes when spending.
 * Result: {ok:true, cost:"interaction"|"action"|"bonus"|null} (null cost outside combat),
 * {ok:false, issue:string} or null on refusal/unknown outcome. Never retry an unknown result blindly.
 * reset(token) is GM-only; it restores just the free interaction, not other actions or source payments.
 * Do not also call spend for a monitored manual door, key, weapon-set change or native Loot action.
 */
export const objectInteractions = Object.freeze({
  preview: token => request(token, "preview"),
  spend: token => request(token, "spend"),
  reset: token => request(token, "reset")
});

// These hooks report changes after the action. Never infer an actor from the nearest token.
// A post-action budget conflict is surfaced to the GM instead of reversing a completed change.
function observed(token) {
  if ( !actingGM() || !token?.actor || current()?.uuid !== token.uuid ) return;
  const turn = turnOf(token);
  return inTurn([token.actor], async () => {
    if ( !actingGM() || current()?.uuid !== token.uuid || turn !== turnOf(token) ) return;
    const cost = objectCost(token, true);
    if ( cost.issue ) {
      log.warn("object interaction", token.name, cost.issue);
      ui.notifications.warn(loc(`Hidden.Budget.${cost.issue}`, { name: token.name }));
    } else if ( cost.spend ) await spendObject(cost, { queued: true });
  });
}

function attributed(options, userId) {
  const marker = options?.[MARK];
  if ( !actingGM() || !marker ) return null;
  const token = current();
  const user = game.users.get(userId);
  if ( !token?.actor || !user || token.uuid !== marker.token || marker.turn !== turnOf(token) ) return null;
  return token.actor.testUserPermission(user, "OWNER") ? token : null;
}

// The published UI writes layout.weapons.active when switching numbered sets. Only a real
// switch of an existing, unchanged layout counts. Ignore item updates, seed/import, temporary
// spell weapons and restoration. Actor writes can be coalesced by Combat UI's save debounce.
function switchedTo(changes) {
  const weapons = changes?.flags?.[BAR]?.layout?.weapons;
  return weapons && !weapons.wield ? weapons.active : null;
}

export function markSet(actor, changes, options) {
  const token = current();
  if ( !token || token.actor?.uuid !== actor.uuid || !actor.isOwner || !game.modules.get(BAR)?.active ) return;
  const index = switchedTo(changes);
  if ( !Number.isInteger(index) ) return;
  const before = actor.getFlag(BAR, "layout")?.weapons;
  if ( !before || before.wield || before.active === index || !before.sets?.[index] ) return;
  // Some Foundry update paths retain the full array even when it did not change.
  const sets = changes.flags[BAR].layout.weapons.sets;
  if ( sets !== undefined && JSON.stringify(sets) !== JSON.stringify(before.sets) ) return;
  const held = before.sets[before.active] ?? [];
  const next = before.sets[index];
  if ( ![...held, ...next].some(ref => ref && held.includes(ref) !== next.includes(ref)) ) return;
  options[MARK] = { token: token.uuid, turn: turnOf(token), index };
}

export function afterSet(actor, changes, options, userId) {
  const token = attributed(options, userId);
  if ( token && token.actor.uuid === actor.uuid && Number.isInteger(options[MARK].index)
    && switchedTo(changes) === options[MARK].index && actor.getFlag(BAR, "layout")?.weapons?.active === options[MARK].index ) {
    return observed(token);
  }
}

// The GM cannot see another user's selected tokens. An actual primary press on a drawn
// door control is correlated on the originating client. Plain wall updates carry no marker.
let press = null;
function rememberPress(event) {
  press = null;
  if ( !event.isTrusted || event.button !== 0 || !current() || game.user.isGM ) return;
  const view = globalThis.canvas?.app?.canvas ?? globalThis.canvas?.app?.view;
  if ( !view || event.target !== view ) return;
  const rect = view.getBoundingClientRect();
  const screen = canvas.app.screen;
  press = { time: Date.now(), x: (event.clientX - rect.left) * (screen?.width ?? rect.width) / rect.width,
    y: (event.clientY - rect.top) * (screen?.height ?? rect.height) / rect.height };
}

export function markDoor(wall, changes, options, pointer=press) {
  if ( !pointer || Date.now() - pointer.time > 750 || game.user.isGM || !isDoorWall(wall) ) return;
  const { OPEN, CLOSED } = CONST.WALL_DOOR_STATES;
  if ( !((wall.ds === CLOSED && changes.ds === OPEN) || (wall.ds === OPEN && changes.ds === CLOSED)) ) return;
  const selected = canvas.tokens.controlled;
  const token = selected.length === 1 ? selected[0].document : null;
  if ( !token?.actor?.isOwner || current()?.uuid !== token.uuid || token.parent !== wall.parent ) return;
  const bounds = wall.object?.doorControl?.getBounds?.();
  const inside = bounds?.contains?.(pointer.x, pointer.y) ?? (bounds && pointer.x >= bounds.x && pointer.x <= bounds.x + bounds.width
    && pointer.y >= bounds.y && pointer.y <= bounds.y + bounds.height);
  if ( !inside ) return;
  press = null;
  options[MARK] = { token: token.uuid, turn: turnOf(token), wall: wall.uuid };
}

export function afterDoor(wall, changes, options, userId) {
  const token = attributed(options, userId);
  if ( !token || game.users.get(userId).isGM || !isDoorWall(wall) || options[MARK].wall !== wall.uuid
    || ![CONST.WALL_DOOR_STATES.OPEN, CONST.WALL_DOOR_STATES.CLOSED].includes(changes.ds) || changes.ds !== wall.ds ) return;
  if ( wallDistance(token, wall) <= sceneSetting("reach", token.parent) ) return observed(token);
}

export function registerObjectInteractions() {
  CONFIG.queries[QUERY] = handle;
  route(LOCK_ATTEMPT_HOOK, "2014 key use", ({ token, method, outcome }) => {
    if ( method === "key" && outcome === "success" ) return observed(token);
  });
  route("preUpdateActor", "mark numbered set switch", markSet);
  route("updateActor", "record numbered set switch", afterSet);
  globalThis.document?.addEventListener?.("pointerdown", rememberPress, true);
  route("preUpdateWall", "mark manual door", (wall, changes, options) => markDoor(wall, changes, options));
  route("updateWall", "record manual door", afterDoor);
}
