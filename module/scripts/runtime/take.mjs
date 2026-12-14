/**
 * Prendre dans une source de butin (cadavre ou conteneur, SPEC §3.1–3.2) : le joueur demande, le MJ actif vérifie
 * et exécute (le joueur n'a aucun droit sur la source). Requête du cœur V14 : `User#query`, le gestionnaire reçoit
 * l'utilisateur qui demande (documents/collections/users.mjs:230).
 */
import { MODULE_ID, loc, setting, sceneSetting, log } from "../shared.mjs";
import { transferNow } from "../adapter/dnd5e.mjs";
import { inTurn } from "../adapter/ledger.mjs";
import { resolveSource } from "../adapter/sources.mjs";
import { stolenFlag } from "../core/theft.mjs";
import { clearIfEmpty, isPileRegion } from "../adapter/drop.mjs";
import { behaviorConcealed, boxInSight } from "../adapter/hidden.mjs";
import { playForAll, SOUNDS } from "./feedback.mjs";
import { forceableRefusal } from "../core/force.mjs";
import { heldBy, reservedNow } from "../adapter/end-loot.mjs";
import { engineObjectInteractions, engineExtraTurn } from "../adapter/engine.mjs";
import { includesToken, combatLootMode, lootableInCombat, takeCost, paidKey } from "../core/combat-loot.mjs";
import { askForce, tellForced } from "./force.mjs";

const TAKE_QUERY = `${MODULE_ID}.take`;

/** Les sources où l'on prend (SPEC §3.1–3.2). */
export const TAKE_KINDS = ["corpse", "container"];

/** Ce qui voyage dans une requête pour désigner une source. */
export const sourceRef = source => ({ kind: source.kind, uuid: source.uuid });

/**
 * Envoie une requête au MJ actif (ou l'exécute si l'on est lui). Un refus devient un avertissement, jamais une erreur. `timeout` :
 * pour une requête qui attend exprès (la fouille, qui conclut à la fin de sa durée).
 * `onRefusal(err)` (lot 1): called with a refusal before it is shown; returning `true` means the caller deals with it (a refusal
 * the player may force, runtime/force.mjs) and nothing is notified here.
 */
export async function askGM(name, handler, payload, { timeout=15000, onRefusal=null }={}) {
  const gm = game.users.activeGM;
  if ( !gm ) { ui.notifications.warn(loc("Notice.NoGM")); return null; }
  if ( gm.isSelf ) {
    try { return await handler(payload, { user: game.user }); }
    catch(err) { return refused(name, err, onRefusal); }
  }
  // Lot 0 (audit of 2026-11-26, defect 7): the query used to give up after `timeout` and say « refused » while the GM client,
  // merely slow (a compendium to load, a queue of gestures), carried it out anyway. Now: after `timeout` the player is told the
  // GM has not answered yet, and the wait goes on until the real answer — up to `GM_PATIENCE_MS`, after which the message says
  // the truth: no answer, the gesture may still be done.
  let waiting = null;
  const slow = setTimeout(() => { waiting = ui.notifications.info(loc("Notice.StillWaiting"), { permanent: true }); }, timeout);
  try {
    return await gm.query(name, payload, { timeout: Math.max(timeout, GM_PATIENCE_MS) });
  } catch(err) {
    if ( !/timed? ?out/i.test(err.message) ) return refused(name, err, onRefusal);
    log.warn(`${name}: no answer from the GM client`, err.message);
    ui.notifications.warn(loc("Notice.NoAnswer"));
    return null;
  } finally {
    clearTimeout(slow);
    if ( waiting ) ui.notifications.remove?.(waiting);
  }
}

/** How long a request waits for the GM client before saying it got no answer (ms). */
const GM_PATIENCE_MS = 90000;

/** A refusal: the reason the GM client gave, as a warning — never a console error (the Core scenarios count them). */
function refused(name, err, onRefusal=null) {
  log.warn(`${name} refused:`, err.message);
  if ( onRefusal?.(err) === true ) return null;
  ui.notifications.warn(loc("Notice.Refused", { reason: err.message }));
  return null;
}

/**
 * Les contrôles communs chez le MJ : la source et le personnage existent, le joueur le possède, il est à portée.
 * Lot 1 — `canForce`: for a gesture whose « too far » and « a wall is in the way » may be overridden by the player (suite rule).
 * The refusal then carries the mark of core/force.mjs; sent again with `force: true`, the gesture goes on and `forced` gives
 * the reason that was overridden, for the caller to tell the GM. Ownership, a hidden container and « GM only » are never forced.
 * @returns {{ source: object, looter: TokenDocument, forced?: string }}
 */
export function checkAccess({ source: ref, looter: looterUuid, force=false }, user, { canForce=false }={}) {
  const source = resolveSource(ref);
  const looter = fromUuidSync(looterUuid, { strict: false });
  if ( !source || !looter?.actor || !source.exists() ) throw new Error(loc("Refus.Introuvable"));
  if ( !looter.actor.testUserPermission(user, "OWNER") ) throw new Error(loc("Refus.PasAToi"));
  if ( user.isGM ) return { source, looter };
  if ( ["container", "zone"].includes(source.kind) && behaviorConcealed(source.doc) ) throw new Error(loc("Refus.Introuvable"));
  if ( (source.kind === "corpse") && (setting("whoLoots") === "gm") ) throw new Error(loc("Refus.MJSeul"));
  // Lot 0 (defect 16): within reach is not enough — no wall between the character and what it searches.
  const obstacle = (source.distance(looter) > sceneSetting("reach", looter.parent)) ? loc("Refus.Loin")
    : (!boxInSight(looter, source.box()) ? loc("Refus.Mur") : null);
  if ( !obstacle ) return { source, looter };
  if ( !canForce ) throw new Error(obstacle);
  if ( !force ) throw forceableRefusal(obstacle);
  return { source, looter, forced: obstacle };
}

/**
 * Demande au MJ actif de déplacer des objets de la source vers le personnage du token qui agit.
 * @param {object} source
 * @param {TokenDocument} looter
 * @param {{ itemIds?: string[], coins?: boolean, quantities?: Record<string, number> }} what
 *   quantities (lot 1): how many of a stack, by item id; the whole stack without it.
 */
export function requestTake(source, looter, what) {
  // 0.25.0: in combat, a missing action (or not this character's turn) is a refusal the player may force.
  return askForce(TAKE_QUERY, handleTake,
    { source: sourceRef(source), looter: looter.uuid, itemIds: what.itemIds ?? [], coins: !!what.coins,
      ...(what.quantities ? { quantities: what.quantities } : {}) });
}

/** Chez le MJ : contrôle puis transfert. Une erreur levée ici revient au joueur comme refus. */
async function handleTake(payload, { user }) {
  const { source, looter } = checkAccess(payload, user);
  // Prendre ne vaut que pour un cadavre ou un conteneur : un marchand se paie (`shopDeal`), des poches se volent (`steal`)
  // (journal, 2026-11-18 ; refus non forçable).
  if ( !user.isGM && !TAKE_KINDS.includes(source.kind) ) throw new Error(loc("Refus.Introuvable"));
  if ( source.locked() ) throw new Error(loc("Lock.Locked"));
  if ( !source.actor ) throw new Error(loc("Refus.Introuvable"));
  // Lot 3: a corpse held for the end-of-combat loot is not taken from before the GM validates (forcing goes through the search).
  // 0.25.0: the same while its combat runs, when the end-of-combat loot will hold it.
  if ( !user.isGM && (source.kind === "corpse") && (heldBy(source.doc) || reservedNow(source.doc)) ) throw new Error(loc("EndLoot.Held"));
  let cost;
  const owner = (source.kind === "container") ? source.doc.system.owner : "";
  const stolen = owner ? stolenFlag({ from: owner, fromUuid: source.uuid, place: source.doc.parent?.parent?.name,
    time: game.time.worldTime }) : null;
  // Deux prises à la même source (deux joueurs sur « Tout prendre ») passent l'une après l'autre : la seconde ne voit que
  // ce que la première a laissé.
  const taken = await inObjectTurn([source.actor, looter.actor], looter, async pay => {
    // Le tour venu, la source a pu disparaître : un tas vidé par la prise d'avant est parti avec sa région.
    if ( !source.exists() ) throw new Error(loc("Refus.Introuvable"));
    // Another request for this actor may have spent the action while this request waited.
    cost = combatCost(source, looter, user, !!payload.force);
    const quantities = (payload.quantities && (typeof payload.quantities === "object")) ? payload.quantities : null;
    const moved = await transferNow(source.actor, looter.actor, { itemIds: payload.itemIds, coins: payload.coins, stolen, quantities });
    if ( source.kind === "container" ) await clearIfEmpty(source.doc.parent);   // un tas au sol vidé disparaît (§3.8)
    if ( cost.spend && (moved.names.length || moved.coins.length) ) await payAction(cost, looter, pay);
    return moved;
  });
  if ( cost.forced && (taken.names.length || taken.coins.length) ) tellForced(user, loc("CombatLoot.ForcedWhat", { name: looter.name, source: source.name }), cost.forced);
  announce(looter, source, taken, !!stolen);
  if ( taken.names.length || taken.coins.length ) playForAll(SOUNDS.coins, 0.6);   // 2026-10-28 : prendre s'entend (les pièces)
  return taken;
}

/* ---- 0.25.0: looting during a combat (core/combat-loot.mjs) ---- */

/** The started combat this token takes part in, or null. */
function combatOfToken(token) {
  if ( game.combat?.started && includesToken(game.combat, token) ) return game.combat;
  return game.combats?.find(c => c.started && includesToken(c, token)) ?? null;
}

// Loot owns only receipts for previously paid sources. Keep the old key so a current
// receipt survives an upgrade, but never read or write the former free-interaction bit.
function account(looter, combat) {
  const key = `objectEconomy.${looter.id}`;
  const turn = paidKey(combat, looter.actor.id, "interaction", engineExtraTurn(combat));
  const record = combat.getFlag(MODULE_ID, key);
  return { key, turn, sources: record?.turn === turn ? record.sources ?? [] : [] };
}

// Always acquire the Loot document queue before the Core queue. Quote, transfer, and pay
// in one Core turn lock, so a competing interaction cannot consume the quote mid-transfer.
export function inObjectTurn(documents, looter, run) {
  return inTurn(documents, () => {
    if ( !looter || !combatOfToken(looter) ) return run();
    const api = engineObjectInteractions();
    if ( !api?.withLock ) throw new Error(loc("Hidden.Budget.noAction", { name: looter.actor.name }));
    return api.withLock(looter, run);
  });
}

export function objectCost(looter, simple=false) {
  const combat = combatOfToken(looter);
  if ( !combat ) return {};
  const quote = engineObjectInteractions()?.cost?.(looter, { simple });
  if ( !quote?.spend ) return { issue: quote?.issue ?? "noAction" };
  return { ...quote, combat, looter, actor: looter.actor, simple };
}

// Keys and disarming have no transfer; Core's public pay method serializes them.
// A transaction already holding Core's lock must use the supplied payment callback.
export async function spendObject(cost, { pay }={}) {
  if ( !cost.spend ) return;
  if ( !game.users.activeGM?.isSelf ) throw new Error(loc("Refus.MJSeul"));
  const { looter, combat, actor, simple, turn } = cost;
  const ledger = cost.key && account(looter, combat);
  if ( ledger && ledger.sources.includes(cost.key) ) return;
  const options = { simple, turn };
  const result = pay ? await pay(looter, options) : await engineObjectInteractions()?.pay?.(looter, options);
  if ( !result?.ok || !result.cost ) {
    const issue = result?.issue ?? "notYourTurn";
    throw new Error(loc(`Hidden.Budget.${issue}`, { name: actor.name }));
  }
  if ( ledger ) await combat.setFlag(MODULE_ID, ledger.key, { turn: ledger.turn, sources: [...ledger.sources, cost.key] });
}

export function requireObjectCost(looter, simple=false) {
  const cost = objectCost(looter, simple);
  if ( cost.issue ) throw new Error(loc(`Hidden.Budget.${cost.issue}`, { name: looter.actor.name }));
  return cost;
}

/**
 * At the GM: what taking from this source costs now. Throws when the world closes looting in combat (`combatLoot: off`), or when the
 * Use an Object action is missing — a refusal the player may force (suite rule). Returns `{ spend, key, actor }` to pay after the take, or
 * `{ forced }` (the reason set aside) when forced. The GM's own gestures cost nothing.
 */
export function combatCost(source, looter, user, force) {
  if ( user.isGM || !game.combats?.some(c => c.started) ) return {};
  const mode = combatLootMode(setting("combatLoot"));
  const combat = combatOfToken(looter) ?? (game.combat?.started ? game.combat : null);
  if ( combat && !lootableInCombat(mode, source.kind) ) {
    if ( !force ) throw forceableRefusal(loc("CombatLoot.Closed"));
    return { forced: loc("CombatLoot.Closed") };
  }
  const fighting = !!combatOfToken(looter);
  const pile = (source.kind === "container") && isPileRegion(source.doc?.parent);
  const cost = takeCost({ mode, kind: source.kind, pile, fighting });
  if ( !cost ) return {};
  const key = pile ? null : source.uuid;
  if ( key && account(looter, combat).sources.includes(key) ) return {};
  const payment = objectCost(looter, cost === "interaction");
  if ( !payment.issue ) return { ...payment, key };
  const reason = loc(`Hidden.Budget.${payment.issue}`, { name: looter.actor.name });
  if ( !force ) throw forceableRefusal(reason);
  return { forced: reason };
}

/** Spends the Use an Object action once for this source this turn, and says so to the table (floating text over the looter). */
export async function payAction(cost, looter, pay) {
  await spendObject(cost, { pay });
  log.info(`${looter.name} looted using ${cost.spend}`);
}

/** Message de ce qui a été pris, au MJ seulement ou à tous (réglage `announce`). Le vrai nom de la source, côté MJ. */
export function announce(looter, source, taken, stolen=false) {
  const mode = setting("announce");
  if ( (mode === "none") || (!taken.names.length && !taken.coins.length) ) return;
  const coins = taken.coins.map(c => `${c.value} ${CONFIG.DND5E.currencies[c.key]?.abbreviation ?? c.key}`);
  const content = `<p>${loc(stolen ? "Chat.Stole" : "Chat.Took", { looter: looter.name, corpse: source.name,
    what: [...taken.names, ...coins].join(", ") })}</p>`;
  const whisper = (mode === "gm") ? game.users.filter(u => u.isGM).map(u => u.id) : [];
  ChatMessage.implementation.create({ content, whisper, speaker: ChatMessage.implementation.getSpeaker({ token: looter }),
    flags: { [MODULE_ID]: { take: true } } });
}

export function registerTake() {
  CONFIG.queries[TAKE_QUERY] = handleTake;
}
