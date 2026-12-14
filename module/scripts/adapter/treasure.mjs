/** 2014 treasure and magic item resolution. */
import { MODULE_ID, log, setting } from "../shared.mjs";
import {
  hasTreasure, individualRow, hoardExtras, POCKETS, POCKETS_FORMULA, POCKET_TYPES, pickRange, shortName, linkedItemUuid,
  HOARDS
} from "../core/treasure.mjs";
import { createMagicResolver, isLegacyLink } from "./legacy-magic.mjs";
import { magicVariantFaces } from "../core/legacy-magic.mjs";
import { addCoins } from "../core/loot.mjs";
import { GENERIC_TABLES } from "../core/tables.mjs";
import { matchRule } from "../core/end-loot.mjs";

const SRD_EQUIPMENT = "dnd5e.items";
const TRINKET_IMG = "icons/commodities/treasure/box-jade-tassel.webp";
const equipmentPack = () => game.packs.get(SRD_EQUIPMENT) ? SRD_EQUIPMENT : null;
const rollTotal = async formula => (await new Roll(formula).evaluate({ allowInteractive: false })).total;
const itemUuid = (pack, id) => `Compendium.${pack}.Item.${id}`;

/**
 * One roll at a time per corpse or chest (lot 0, audit of 2026-11-26, defect 5): a second request that arrives while the first
 * is still drawing gets the same result instead of drawing again — the « rolled » flag used to be written last, after the items.
 */
const rolling = new Map();
function once(key, run) {
  if ( !rolling.has(key) ) rolling.set(key, run().finally(() => rolling.delete(key)));
  return rolling.get(key);
}

/** Le cadavre a-t-il déjà été tiré ? */
export function isRolled(actor) {
  return !!actor.getFlag(MODULE_ID, "rolled");
}

/**
 * Lot 3: the custom table rule (by CR, creature type and size) that applies to this creature, or null. Rules are a hidden world
 * setting (`lootRules`), edited in the « Loot tables » window.
 */
export function lootRuleFor(actor) {
  const details = actor?.system?.details ?? {};
  let rules = [];
  try { rules = setting("lootRules")?.rules ?? []; } catch { rules = []; }
  return matchRule(rules, { cr: details.cr, type: details.type?.value ?? "", size: actor?.system?.traits?.size ?? "" });
}

/**
 * Peut-il y avoir quelque chose à tirer (pour le curseur avant la première fouille) ?
 * Une préférence de trésor, des poches, ou une table propre au PNJ.
 */
export function mayHaveTreasure(actor) {
  if ( isRolled(actor) ) return false;
  const details = actor.system.details ?? {};
  return hasTreasure(details.treasure?.value, details.type?.value) || POCKET_TYPES.has(details.type?.value)
    || !!actor.getFlag(MODULE_ID, "table") || !!lootRuleFor(actor);
}

/** Données d'un objet de compendium, prêtes à créer (null si introuvable). */
async function fromPack(uuid, changes={}) {
  const item = await fromUuid(uuid).catch(() => null);
  if ( !(item instanceof Item) ) return null;
  const data = game.items.fromCompendium(item);
  return foundry.utils.mergeObject(data, changes);
}

async function rollCoins(formulas) {
  const coins = {};
  for ( const [denom, formula] of Object.entries(formulas) ) coins[denom] = await rollTotal(formula);
  return coins;
}

function valuable(kind, { value, count }) {
  return { type: "loot", name: game.i18n.localize("DLO.Tables." + kind), img: TRINKET_IMG,
    system: { quantity: count, price: { value, denomination: "gp" } } };
}

/**
 * Un résultat de table devenu objet : document lié, lien @UUID dans le texte, ou objet « butin » nommé d'après le
 * texte. Une case « rien » des tables génériques (`flags.darsh-loot.nothing`) ne donne rien.
 */
async function itemFromResult(result) {
  if ( result.flags?.[MODULE_ID]?.nothing ) return null;
  const uuid = (result.type === "document" ? result.documentUuid : null) ?? linkedItemUuid(result.description ?? result.text);
  if ( uuid ) {
    const data = await fromPack(uuid);
    if ( data ) return data;
    // Un résultat qui désigne un document introuvable (compendium absent de ce monde) ne donne rien : mieux que de
    // fabriquer un objet « butin » au nom du sort attendu (vu le 2026-10-01 sur les tables de sorts de la campagne).
    if ( result.type === "document" ) {
      console.warn(`${MODULE_ID} | table: document not found, result skipped —`, uuid);
      return null;
    }
  }
  const text = result.description || result.name || result.text;
  if ( !text ) return null;
  return { name: shortName(text), type: "loot", img: result.img || TRINKET_IMG,
    system: { quantity: 1, description: { value: `<p>${text}</p>` } } };
}

/**
 * Tire le trésor d'un cadavre : pièces du trésor individuel (sous forme de gemmes / objets d'art selon son thème),
 * poches d'un humanoïde, table propre au PNJ (`flags.darsh-loot.table`, une UUID de table). À appeler chez le MJ.
 * @returns {Promise<{ items: object[], coins: object }>}  Ce qui a été ajouté (pour les journaux et les tests).
 */
export function rollTreasure(actor, options={}) {
  if ( isRolled(actor) ) return Promise.resolve({ items: [], coins: {}, already: true });
  return once(actor.uuid, () => rollTreasureNow(actor, options));
}

async function rollTreasureNow(actor, { pockets=true, individual=true }={}) {
  const details = actor.system.details ?? {};
  const preferences = details.treasure?.value ?? [];
  const items = [];
  let coins = {};
  // Lot 3: a custom table rule adds its draws to the DMG treasure, or replaces it (coins and pockets).
  const rule = lootRuleFor(actor);
  if ( rule?.effect === "replace" ) { individual = false; pockets = false; }

  if ( individual && hasTreasure(preferences, details.type?.value) ) {
    coins = await rollCoins(individualRow(details.cr, await rollTotal("1d100")));
  }

  const equipment = equipmentPack();
  if ( pockets && POCKET_TYPES.has(details.type?.value) && equipment ) {
    const roll = await new Roll(POCKETS_FORMULA).evaluate({ allowInteractive: false });
    const row = pickRange(POCKETS, roll.total);
    for ( const entry of row?.items ?? [] ) {
      const quantity = (typeof entry.quantity === "string")
        ? (await new Roll(entry.quantity).evaluate({ allowInteractive: false })).total : entry.quantity;
      const data = await fromPack(itemUuid(equipment, entry.id), { "system.quantity": quantity });
      if ( data ) items.push(data);
    }
    if ( row?.trinket ) items.push({ name: game.i18n.localize("DLO.Tables.Trinket"), type: "loot",
      img: TRINKET_IMG, system: { quantity: 1 } });
  }

  if ( rule ) items.push(...await drawItems(rule.table, rule.draws));
  const own = actor.getFlag(MODULE_ID, "table");
  if ( own ) items.push(...await drawItems(own, 1));

  // The flag (and the coins) first, the items next: nothing is drawn twice if another request arrives in between. Items that
  // cannot be created take the flag back, so the corpse is not left « rolled » and empty.
  const before = { ...actor.system.currency };
  const update = { [`flags.${MODULE_ID}.rolled`]: true };
  if ( Object.keys(coins).length ) update["system.currency"] = addCoins(before, coins);
  await actor.update(update);
  try {
    if ( items.length ) await actor.createEmbeddedDocuments("Item", items);
  } catch(err) {
    const back = { [`flags.${MODULE_ID}.rolled`]: false };
    if ( Object.keys(coins).length ) back["system.currency"] = before;
    // If the rollback fails too, the corpse keeps its coins without its items: say so instead of hiding it.
    await actor.update(back).catch(e => log.error(`treasure rollback failed on ${actor.uuid}: coins kept, items missing`, e));
    throw err;
  }
  return { items: items.map(i => i.name), coins };
}

/**
 * Crée dans le monde les tables génériques de conteneurs (core/tables.mjs), dans le dossier « Butin — tables », sans
 * doublon (une table déjà créée, reconnue par son drapeau, est laissée telle que le MJ l'a modifiée). À appeler chez le MJ.
 * @returns {Promise<RollTable[]>}  Les tables créées cette fois-ci.
 */
export async function createGenericTables() {
  const equipment = equipmentPack();
  if ( !equipment ) throw new Error(SRD_EQUIPMENT);
  let folder = game.folders.find(f => (f.type === "RollTable") && f.getFlag(MODULE_ID, "tables"));
  folder ??= await Folder.implementation.create({ name: game.i18n.localize("DLO.Tables.Folder"), type: "RollTable",
    color: "#6b5634", flags: { [MODULE_ID]: { tables: true } } });
  const nothing = game.i18n.localize("DLO.Tables.Nothing");
  const created = [];
  for ( const def of GENERIC_TABLES ) {
    if ( game.tables.find(t => t.getFlag(MODULE_ID, "generic") === def.key) ) continue;
    const results = [];
    for ( const [from, to, id] of def.results ) {
      const base = { range: [from, to], weight: to - from + 1 };
      if ( !id ) { results.push({ ...base, type: "text", description: nothing, flags: { [MODULE_ID]: { nothing: true } } }); continue; }
      const uuid = itemUuid(equipment, id);
      const item = await fromUuid(uuid).catch(() => null);
      if ( !item ) { results.push({ ...base, type: "text", description: nothing, flags: { [MODULE_ID]: { nothing: true } } }); continue; }
      results.push({ ...base, type: "document", documentUuid: uuid, name: item.name, img: item.img });
    }
    const [table] = await RollTable.implementation.createDocuments([{
      name: game.i18n.localize(`DLO.Tables.${def.key}`), formula: def.formula, img: def.img, replacement: true,
      displayRoll: false, folder: folder.id, results, flags: { [MODULE_ID]: { generic: def.key } }
    }]);
    created.push(table);
  }
  return created;
}

/** Les objets tirés sur une table (UUID), `draws` fois. */
export async function drawItems(uuid, draws) {
  const table = await fromUuid(uuid).catch(() => null);
  const items = [];
  if ( !table ) return items;
  for ( let i = 0; i < draws; i++ ) {
    const { results } = await table.roll();
    for ( const result of results ) {
      const data = await itemFromResult(result);
      if ( data ) items.push(data);
    }
  }
  return items;
}

// Explicit 2014 RollTable mapping takes precedence. Do not guess by translated title
// or pick a different percentile if a licensed result is unavailable.
async function magicDraw(behavior, letter, items, pending, substitutions, resolve) {
  const roll = await rollTotal("1d100");
  const uuid = behavior.getFlag?.(MODULE_ID, "magicTables")?.[letter];
  const table = uuid ? await fromUuid(uuid).catch(() => null)
    : game.tables?.find?.(t => t.getFlag?.(MODULE_ID, "magicTable") === letter);
  const matches = table?.results?.filter(r => r.range?.[0] <= roll && roll <= r.range[1]);
  if ( matches?.length === 1 ) {
    const result = matches[0];
    const link = result.documentUuid || linkedItemUuid(result.description);
    const item = link && await fromUuid(link).catch(() => null);
    if ( item instanceof Item && isLegacyLink(item, link) ) { items.push(game.items.fromCompendium(item)); return; }
  }
  const faces = magicVariantFaces(letter, roll);
  const variant = faces > 1 ? await rollTotal("1d" + faces) : null;
  const draw = { table: letter, roll, variant };
  const result = await resolve(draw);
  if ( !result.items.length ) pending.push({ ...draw, name: result.name });
  else {
    for ( const item of result.items ) {
      const data = game.items.fromCompendium(item);
      if ( result.displayName ) data.name = result.displayName;
      items.push(data);
    }
    if ( result.equivalent ) substitutions.push({ ...draw, name: result.name, replacement: result.items[0].name });
  }
}

async function notifyMagic(actor, pending, key) {
  const rolls = pending.map(p => p.table + " " + p.roll + (p.variant ? " (" + p.variant + ")" : "")
    + " " + p.name + (p.replacement ? " → " + p.replacement : "")).join(", ");
  const message = game.i18n.format(key, { rolls });
  const whisper = game.users.filter(u => u.isGM).map(u => u.id);
  if ( !whisper.length ) return;
  await ChatMessage.implementation.create({
    whisper, content: "<p>" + foundry.utils.escapeHTML(actor.name + " — " + message) + "</p>"
  });
}

export function rollContainer(behavior, actor) {
  if ( behavior.system.rolled ) return Promise.resolve({ items: [], coins: {}, already: true });
  return once(behavior.uuid, () => rollContainerNow(behavior, actor));
}

async function rollContainerNow(behavior, actor) {
  const { table, draws, hoard } = behavior.system;
  const pending = [];
  const substitutions = [];
  const items = [];
  let coins = {};
  if ( table && (draws > 0) ) items.push(...await drawItems(table, draws));

  if ( (hoard !== "") && HOARDS[hoard] ) {
    const band = Number(hoard);
    const row = HOARDS[band];
    coins = await rollCoins(row.coins);
    const { valuable: treasure, magic } = hoardExtras(band, await rollTotal("1d100"));
    if ( treasure ) items.push(valuable(treasure.kind, { value: treasure.value, count: await rollTotal(treasure.dice) }));
    const resolve = magic.length ? createMagicResolver() : null;
    for ( const [letter, dice] of magic ) {
      const count = dice ? await rollTotal(dice) : 1;
      for ( let i = 0; i < count; i++ ) await magicDraw(behavior, letter, items, pending, substitutions, resolve);
    }
  }

  // Marked first (see `rollTreasure`); a chest whose items cannot be created is not left « rolled » and empty.
  const update = { "system.rolled": true };
  const rollback = { "system.rolled": false };
  if ( pending.length ) {
    const key = "flags." + MODULE_ID + ".pendingMagic";
    rollback[key] = behavior.getFlag?.(MODULE_ID, "pendingMagic") ?? [];
    update[key] = [...rollback[key], ...pending];
  }
  await behavior.update(update);
  try {
    if ( items.length ) await actor.createEmbeddedDocuments("Item", items);
  } catch(err) {
    // If the rollback fails too, the chest stays « rolled » and empty: say so instead of hiding it.
    await behavior.update(rollback)
      .catch(e => log.error(`treasure rollback failed on ${behavior.uuid}: left rolled without its items`, e));
    throw err;
  }
  if ( pending.length ) await notifyMagic(actor, pending, "DLO.Tables.MagicPending")
    .catch(e => log.warn("Pending magic rolls", pending, e));
  if ( substitutions.length ) await notifyMagic(actor, substitutions, "DLO.Tables.MagicEquivalent")
    .catch(e => log.warn("Substituted magic rolls", substitutions, e));
  if ( Object.keys(coins).length ) await actor.update({ "system.currency": addCoins(actor.system.currency, coins) });
  return { items: items.map(i => i.name), coins, ...(pending.length ? { pendingMagic: pending } : {}),
    ...(substitutions.length ? { substitutions } : {}) };
}
