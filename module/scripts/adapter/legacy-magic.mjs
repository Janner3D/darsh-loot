import { magicTargets } from "../core/legacy-magic.mjs";
import { setting } from "../shared.mjs";

const SRD = "dnd5e.items";
const LEGACY = new Set(["dnd-phandelver-below", "dnd-tashas-cauldron"]);
const REVISED = new Set(["dnd-dungeon-masters-guide", "dnd-players-handbook", "dnd-monster-manual"]);
const fields = ["system.identifier", "system.type.value", "system.rarity", "system.source"];
const settingOr = (key, fallback) => game.settings?.get ? setting(key) ?? fallback : fallback;

function packageInfo(id, pack, modules) {
  const source = pack.metadata?.packageName || id.split(".")[0];
  const mod = modules?.get(source);
  const authors = Array.from(mod?.authors ?? [], a => a.name ?? a);
  const publisher = [mod?.publisher, mod?.publisher?.name, pack.metadata?.publisher, ...authors]
    .some(a => /^Wizards of the Coast(?:,? LLC)?$/i.test(a));
  const known = LEGACY.has(source);
  const revised = REVISED.has(source) || /(?:^|[._-])2024(?:$|[._-])|^dnd5e\.equipment24/i.test(id);
  return { id, pack, official: known || publisher, known: known || id === SRD, revised };
}

function allowed(doc, info, equivalent=false) {
  const rules = doc?.system?.source?.rules;
  const book = String(doc?.system?.source?.book ?? "").replace(/[^a-z0-9]/gi, "");
  if ( info.revised || /^(?:PHB|DMG|MM|SRD)(?:20)?24$/i.test(book) ) return false;
  if ( rules ) return String(rules) === "2014";
  return info.known || (!info.official && !equivalent);
}

const key = name => String(name ?? "").toLowerCase().replace(/^\+(\d)\s+(.+)$/, "$2 +$1")
  .replace(/[’']/g, "").replace(/[^a-z0-9]/g, "");

const aliases = {
  "Restorative Ointment": "Keoghtom's Ointment", "Handy Haversack": "Heward's Handy Haversack",
  "Efficient Quiver": "Quiver of Ehlonna", "Instant Fortress": "Daern's Instant Fortress",
  "Iron Bands of Binding": "Iron Bands of Bilarro", "Apparatus of the Crab": "Apparatus of Kwalish",
  "Bag of Tricks (Grey)": "Bag of Tricks (Gray)", "Stone of Good Luck (Luckstone)": "Stone of Good Luck"
};

function category(doc) {
  const type = doc.system?.type?.value;
  if ( ["light", "medium", "heavy"].includes(type) ) return "armor";
  if ( ["shield", "rod", "wand", "staff", "potion", "scroll", "ammo", "ring"].includes(type) ) return type;
  if ( doc.type === "weapon" ) return /^Staff of /i.test(doc.name) ? "staff" : "weapon";
  if ( doc.type === "equipment" && /^Ring of /i.test(doc.name) ) return "ring";
  if ( ["trinket", "clothing", "wondrous"].includes(type) || doc.type === "container" ) return "wondrous";
  return null;
}

function matches(doc, target, equivalent) {
  if ( !["equipment", "weapon", "consumable", "container", "tool", "loot", "backpack"].includes(doc.type) ) return false;
  const rarity = doc.system?.rarity;
  if ( equivalent ) return rarity === target.rarity && category(doc) === target.category;
  if ( rarity && rarity !== target.rarity ) return false;
  const names = [key(target.name)];
  if ( target.creature ) names.push(key(target.base + " from " + target.creature), key(target.base + " against " + target.creature));
  if ( aliases[target.name] ) names.push(key(aliases[target.name]));
  if ( target.name.startsWith("Instrument of the Bards, ") ) names.push(key(target.name.split(", ")[1]));
  if ( target.name.startsWith("Feather Token ") ) names.push(key("Quaal's " + target.name));
  if ( target.name.startsWith("Spell Scroll ") ) names.push(key(target.name.replace(" Level", "")));
  return names.includes(key(doc.name)) || names.includes(key(doc.system?.identifier));
}

export function isLegacyLink(item, uuid) {
  const packId = uuid.match(/^Compendium\.(.+)\.Item\./)?.[1];
  const info = packId ? packageInfo(packId, game.packs?.get(packId) ?? {}, game.modules) : {};
  return allowed(item, info);
}

// One cache per chest. Packs are indexed only on demand, never during world startup.
export function createMagicResolver({ packs=game.packs, modules=game.modules,
  configured=settingOr("treasurePacks", ""), equivalent=settingOr("treasureEquivalent", false),
  resolve=fromUuid, die=async n => (await new Roll("1d" + n).evaluate({ allowInteractive: false })).total }={}) {
  const catalog = new Map();
  for ( const [id, pack] of packs?.entries?.() ?? [] ) {
    if ( pack.documentName !== "Item" || pack.visible === false ) continue;
    const info = packageInfo(id, pack, modules);
    if ( !info.revised ) catalog.set(id, info);
  }
  const official = [...catalog.values()].filter(info => info.official && info.id !== SRD);
  const extras = [...new Set(String(configured).split(",").map(id => id.trim()))]
    .map(id => catalog.get(id)).filter(info => info && !info.official && info.id !== SRD);
  const srd = catalog.get(SRD) ?? { id: SRD, known: true };
  const cache = new Map();
  async function rows(info) {
    if ( !info.pack ) return [];
    if ( !cache.has(info.id) ) cache.set(info.id, Promise.resolve().then(() => info.pack.getIndex({ fields }))
      .then(index => [...index.values()]).catch(() => []));
    return cache.get(info.id);
  }
  async function load(info, id, similar=false) {
    try {
      const item = await resolve("Compendium." + info.id + ".Item." + id);
      return item instanceof Item && allowed(item, info, similar) ? item : null;
    } catch { return null; }
  }
  async function find(sources, target, similar=false) {
    for ( const info of sources ) {
      const candidates = (await rows(info)).filter(row => allowed(row, info, similar) && matches(row, target, similar));
      while ( candidates.length ) {
        const index = similar && candidates.length > 1 ? await die(candidates.length) - 1 : 0;
        const [row] = candidates.splice(index, 1);
        const item = await load(info, row._id, similar);
        if ( item && matches(item, target, similar) ) return item;
      }
    }
    return null;
  }
  return async ({ table, roll, variant=null }) => {
    const targets = magicTargets(table, roll, variant);
    const name = targets.map(t => t.name).join(" + ");
    const items = [];
    let substituted = false;
    let displayName;
    for ( const target of targets ) {
      async function exact(sources) {
        const specific = await find(sources, target);
        if ( specific || !target.base ) return specific;
        const generic = await find(sources, { ...target, name: target.base, creature: null });
        if ( generic ) displayName = target.name;
        return generic;
      }
      let item = await exact(official) ?? (target.id ? await load(srd, target.id) : null) ?? await exact(extras);
      if ( !item && equivalent && targets.length === 1 ) {
        item = await find([...official, srd, ...extras], target, true);
        substituted = !!item;
      }
      if ( !item ) return { name, items: [], equivalent: false };
      items.push(item);
    }
    return { name, items, equivalent: substituted, ...(displayName ? { displayName } : {}) };
  };
}
