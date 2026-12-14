/**
 * Players' deposit (2026-12-06, Virlix on Discord, user's decision; rules in core/deposit.mjs): a player drags an item, or the
 * coins of the purse, from their character's sheet onto the open search window of a container, or onto the container itself on
 * the map, and it goes in. Off unless the GM switches it on (world setting `playerDeposit`, the container's « Players' deposit »
 * box). The player asks, the active GM checks and writes, as one operation inside `inTurn`, like a take (runtime/take.mjs):
 * within reach and no wall in between (a refusal the player may force, the GM being told), never into a locked container,
 * during a combat the same cost as a take. Seen and heard by all: the item flies into the container, a card in the chat log (the
 * `announce` setting, like takes), a floating text over the character.
 */
import { MODULE_ID, loc, setting } from "../shared.mjs";
import { askForce, tellForced } from "./force.mjs";
import { checkAccess, sourceRef, inObjectTurn, combatCost, payAction } from "./take.mjs";
import { ensureStore } from "./containers.mjs";
import { playForAll, SOUNDS } from "./feedback.mjs";
import { canDeposit } from "../core/deposit.mjs";
import { PHYSICAL_TYPES, clampCoins, coinsOf, takenQuantity, COINS_DRAG } from "../core/loot.mjs";
import { operation } from "../adapter/ledger.mjs";
import { moveItemNow, moveCoinsNow, canHandOver, isPileRegion, pileTile, pileImage, COIN_PILE_IMG } from "../adapter/drop.mjs";
import { CONTAINER_TYPE, sceneContainers } from "../adapter/container-behavior.mjs";
import { containerSource } from "../adapter/sources.mjs";
import { coinsLabel } from "../adapter/party.mjs";
import { askQuantity } from "../apps/quantity-dialog.mjs";
import { askCoins } from "../apps/coins-dialog.mjs";

const DEPOSIT_QUERY = `${MODULE_ID}.deposit`;

/** Does this source take deposits from this client's user? (The GM client checks again.) */
export function acceptsDeposit(source, { byGM=game.user.isGM }={}) {
  if ( (source?.kind !== "container") || (source.doc?.type !== CONTAINER_TYPE) ) return false;
  return canDeposit({ mode: setting("playerDeposit"), marked: !!source.doc.system.deposit, pile: isPileRegion(source.doc.parent),
    dropOn: setting("dropMode") !== "off", byGM });
}

/* -------------------------------------------- */
/*  Player side                                 */
/* -------------------------------------------- */

/**
 * Asks the active GM to put an item and / or coins of a character into a container.
 * @param {object} source            A container source (adapter/sources.mjs).
 * @param {TokenDocument} depositor  The character's token.
 * @param {{ item?: string, quantity?: number, coins?: Record<string, number> }} what
 */
export function requestDeposit(source, depositor, what={}) {
  if ( !source || !depositor ) return ui.notifications.warn(loc("Refus.Introuvable"));
  return askForce(DEPOSIT_QUERY, handleDeposit, { source: sourceRef(source), looter: depositor.uuid, item: what.item ?? null,
    quantity: what.quantity ?? null, coins: what.coins ?? null });
}

/** The token of this actor on the container's scene: `preferred` if it is one, the controlled one, else the first. */
function depositorFor(actor, scene, preferred=null) {
  if ( preferred?.actor === actor ) return preferred;
  if ( !scene ) return null;
  const controlled = (canvas.scene === scene) ? canvas.tokens.controlled.map(t => t.document).find(t => t.actor === actor) : null;
  return controlled ?? scene.tokens.find(t => t.actor === actor) ?? null;
}

/**
 * What a drag dropped onto a container brings (the search window, or the container on the map): an item of a character sheet,
 * or coins of its purse (runtime/drop.mjs adds that drag). Asks how many, then the GM. Returns false when the drag is not
 * something to deposit (the caller may do something else with it).
 * @param {object} source
 * @param {TokenDocument|null} looter  The window's character, preferred as the one who deposits.
 * @param {object} data                The drag data.
 */
export async function depositDropped(source, looter, data) {
  const scene = source.doc?.parent?.parent ?? null;
  if ( data?.type === COINS_DRAG ) {
    const actor = fromUuidSync(data.actor, { strict: false });
    if ( !actor?.isOwner ) return false;
    return depositCoins(source, depositorFor(actor, scene, looter), data.key);
  }
  if ( (data?.type !== "Item") || !data.uuid ) return false;
  const item = await fromUuid(data.uuid).catch(() => null);
  if ( !item || !PHYSICAL_TYPES.has(item.type) || !(item.parent instanceof Actor) || !item.parent.isOwner ) return false;
  return depositItem(source, depositorFor(item.parent, scene, looter), item);
}

/** An item dropped onto a container: how many, then the request. */
export async function depositItem(source, depositor, item) {
  if ( !depositor ) { ui.notifications.warn(loc("Drop.NotOnScene")); return true; }
  if ( !acceptsDeposit(source) ) { ui.notifications.warn(loc("Deposit.Off")); return true; }
  if ( source.locked() ) { ui.notifications.warn(loc("Lock.Locked")); return true; }
  const quantity = await askQuantity({ title: loc("Deposit.QuantityTitle", { name: item.name, container: source.name }),
    label: loc("Deposit.Quantity"), max: (item.type === "container") ? 1 : (item.system.quantity ?? 1), ok: loc("Deposit.Confirm"),
    icon: "fa-solid fa-box-open" });
  if ( !quantity ) return true;
  await requestDeposit(source, depositor, { item: item.id, quantity });
  return true;
}

/** Coins dropped onto a container: how many of each, then the request. `key`: the coin that was dragged, filled in. */
export async function depositCoins(source, depositor, key=null) {
  if ( !depositor ) { ui.notifications.warn(loc("Drop.NotOnScene")); return true; }
  if ( !acceptsDeposit(source) ) { ui.notifications.warn(loc("Deposit.Off")); return true; }
  if ( source.locked() ) { ui.notifications.warn(loc("Lock.Locked")); return true; }
  const have = Object.fromEntries(coinsOf(depositor.actor.system.currency).map(c => [c.key, c.value]));
  if ( !Object.keys(have).length ) { ui.notifications.info(loc("Drop.NoCoins")); return true; }
  const coins = await askCoins({ title: loc("Deposit.CoinsTitle", { container: source.name }), have, ok: loc("Deposit.Confirm"),
    preset: (key && have[key]) ? { [key]: have[key] } : {}, icon: "fa-solid fa-box-open" });
  if ( !coins ) return true;
  await requestDeposit(source, depositor, { coins });
  return true;
}

/**
 * The container under a point of the viewed scene that takes deposits from this user, or null: what a drop on the map aims at.
 * A ground pile is left out — dropping on it already joins it (runtime/drop.mjs).
 */
export function depositTargetAt(point) {
  if ( !canvas?.ready || !Number.isFinite(point?.x) || !Number.isFinite(point?.y) ) return null;
  const level = canvas.level?.id ?? null;
  for ( const behavior of sceneContainers(canvas.scene) ) {
    const region = behavior.region;
    if ( isPileRegion(region) || (level && !region.includedInLevel(level)) ) continue;
    if ( !region.polygonTree.testPoint(point) ) continue;
    const source = containerSource(behavior);
    if ( acceptsDeposit(source) ) return source;
  }
  return null;
}

/* -------------------------------------------- */
/*  At the GM                                   */
/* -------------------------------------------- */

/** What the character can really put in of what is asked, read now: `{ item, quantity, coins, any, label }`, or a refusal. */
function possibleDeposit(from, payload) {
  let item = null, quantity = 0;
  if ( payload.item ) {
    item = from.items.get(payload.item);
    if ( !item || !PHYSICAL_TYPES.has(item.type) ) throw new Error(loc("Refus.Introuvable"));
    if ( !canHandOver(from, item.id) ) throw new Error(loc("Drop.NotGear", { item: item.name }));
    quantity = (item.type === "container") ? (item.system.quantity ?? 1) : takenQuantity(item.system.quantity ?? 1, payload.quantity);
  }
  const { coins, any } = clampCoins(payload.coins, from.system.currency);
  if ( !item && !any ) throw new Error(loc("Deposit.Nothing"));
  const label = [item ? ((quantity > 1) ? `${item.name} (${quantity})` : item.name) : "", any ? coinsLabel(coins) : ""].filter(Boolean).join(", ");
  return { item, quantity, coins, any, label };
}

async function handleDeposit(payload, { user }) {
  // Owner of the character, the container is there and found, within reach with no wall in between (forceable).
  const { source, looter, forced: far } = checkAccess(payload, user, { canForce: true });
  if ( (source.kind !== "container") || (source.doc?.type !== CONTAINER_TYPE) ) throw new Error(loc("Refus.Introuvable"));
  if ( !acceptsDeposit(source, { byGM: user.isGM }) ) throw new Error(loc("Deposit.Off"));
  if ( source.locked() ) throw new Error(loc("Lock.Locked"));
  const from = looter.actor;
  possibleDeposit(from, payload);
  // In combat, putting something into a chest costs what taking from it costs (core/combat-loot.mjs), forceable the same way.
  let cost;
  const store = await ensureStore(source.doc);
  if ( !store ) throw new Error(loc("Refus.Introuvable"));

  const put = await inObjectTurn([from, store], looter, async pay => {
    cost = combatCost(source, looter, user, !!payload.force);
    // The turn has come: the container may be gone (a pile emptied meanwhile), the character's items read again.
    if ( !source.exists() ) throw new Error(loc("Refus.Introuvable"));
    const what = possibleDeposit(from, payload);
    const result = await operation({ label: loc("Deposit.Op", { who: from.name, container: source.name }), plan: [what.label],
      journal: !!(what.item && what.any) }, async op => {
      const out = { names: [], coins: {} };
      if ( what.item ) {
        const moved = await moveItemNow(from, store, what.item.id, what.quantity, { op });
        if ( moved.quantity ) out.names.push((moved.quantity > 1) ? `${moved.name} (${moved.quantity})` : moved.name);
        out.img = what.item.img;
      }
      if ( what.any ) out.coins = await moveCoinsNow(from, store, what.coins, { op });
      return out;
    });
    if ( cost.spend && (result.names.length || Object.keys(result.coins).length) ) await payAction(cost, looter, pay);
    return result;
  });
  const any = put.names.length || Object.keys(put.coins).length;
  // A ground pile shows what it holds (one item: its image; several: a bag).
  if ( any && isPileRegion(source.doc.parent) ) {
    const tile = pileTile(source.doc.parent);
    const img = pileImage(store);
    if ( tile && (tile.texture.src !== img) ) await tile.update({ "texture.src": img });
  }
  if ( any ) announceDeposit(looter, source, put);
  tellForced(user, loc("Deposit.ForcedWhat", { who: looter.name, container: source.name }), far ?? cost.forced ?? null);
  return { names: put.names, coins: put.coins };
}

/**
 * Seen and heard by all: the item flies from the character into the container, a floating text over the character, the sound;
 * the card goes to the chat log as takes do (setting `announce`: the GM only, everyone, or no card).
 */
function announceDeposit(depositor, source, put) {
  const what = [...put.names, coinsLabel(put.coins)].filter(Boolean).join(", ");
  playForAll(put.names.length ? SOUNDS.rummage : SOUNDS.coins, 0.6);
  const mode = setting("announce");
  if ( mode === "none" ) return null;
  const scene = depositor.parent;
  const size = scene.grid.size;
  const from = { x: depositor._source.x + ((depositor._source.width * size) / 2), y: depositor._source.y + ((depositor._source.height * size) / 2) };
  const b = source.doc.parent.bounds;
  const to = { region: source.doc.parent.uuid, x: b.x + (b.width / 2), y: b.y + (b.height / 2) };
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ token: depositor, actor: depositor.actor }),
    content: `<p><i class="fa-solid fa-box-open"></i> ${foundry.utils.escapeHTML(loc("Chat.Deposited", { looter: depositor.name, container: source.name, what }))}</p>`,
    whisper: (mode === "gm") ? game.users.filter(u => u.isGM).map(u => u.id) : [],
    flags: { [MODULE_ID]: { deposit: true,
      feedback: { token: depositor.uuid, text: `−${what}`, kind: "prompt", also: [] },
      flyFx: { scene: scene.id, from, to: [], at: [to], img: put.img ?? COIN_PILE_IMG } } }
  });
}

export function registerDepositInit() {
  CONFIG.queries[DEPOSIT_QUERY] = handleDeposit;
}
