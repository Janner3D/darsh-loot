import { describe, it, expect, vi, afterEach } from "vitest";
import { magicTargets, magicOptions, magicVariantFaces } from "../module/scripts/core/legacy-magic.mjs";
import { createMagicResolver, isLegacyLink } from "../module/scripts/adapter/legacy-magic.mjs";

const missing = { table: "A", roll: 100 };
const healing = { table: "A", roll: 1 };
class Document {
  constructor(name, rules="2014", rarity="uncommon", type="equipment", value="trinket") {
    this.name = name;
    this.type = type;
    this.system = { source: { rules }, rarity, type: { value } };
  }
}

function setup() {
  vi.stubGlobal("Item", Document);
  const packs = new Map();
  const modules = new Map();
  vi.stubGlobal("game", { packs, modules });
  const docs = new Map();
  const resolve = vi.fn(async uuid => docs.get(uuid));
  function add(id, ...items) {
    const index = items.map((item, i) => {
      docs.set("Compendium." + id + ".Item." + i, item);
      return { ...item, _id: String(i) };
    });
    const getIndex = vi.fn(async ({ fields }) => {
      expect(fields).toContain("system.source");
      expect(fields).not.toContain("system.source.rules");
      return index;
    });
    packs.set(id, { documentName: "Item", getIndex });
    return getIndex;
  }
  const resolver = (configured="", equivalent=false) => createMagicResolver({ packs, modules, resolve, configured, equivalent });
  return { modules, docs, add, resolver };
}

afterEach(() => vi.unstubAllGlobals());

describe("2014 magic fallback", () => {
  it("identifies every percentile and every subroll, including all 71 non-SRD results", () => {
    let gaps = 0;
    for ( const table of "ABCDEFGHI" ) for ( let roll = 1; roll <= 100; roll++ ) {
      const options = magicOptions(table, roll);
      if ( !options.length ) gaps++;
      for ( let variant = 1; variant <= Math.max(options.length, 1); variant++ ) {
        const targets = magicTargets(table, roll, variant);
        expect(targets.length).toBeGreaterThan(0);
        for ( const target of targets ) {
          expect(target.name).toBeTruthy();
          expect(target.category).toBeTruthy();
          expect(target.rarity).toBeTruthy();
        }
      }
    }
    expect(gaps).toBe(71);
    expect(magicTargets("F", 47)[0].name).toBe("Rod of the Pact Keeper +1");
    expect(magicTargets("G", 75)[0].name).toBe("Rod of the Pact Keeper +2");
    expect(magicTargets("H", 34)[0].name).toBe("Rod of the Pact Keeper +3");
  });
  it("prefers official legacy items over SRD, then configured packs in order, caching indices per chest", async () => {
    const { add, modules, resolver, docs } = setup();
    modules.set("legacy-book", { authors: [{ name: "Wizards of the Coast" }] });
    const potion = () => new Document("Potion of Healing", "2014", "common", "consumable", "potion");
    const official = potion();
    const srd = potion();
    const extra = potion();
    const uuid = "Compendium.dnd5e.items.Item.ytlsBjYsZ7OBSEBs";
    docs.set(uuid, srd);
    const index = add("legacy-book.items", official);
    add("first.items", potion());
    add("second.items", extra);
    const find = resolver(" second.items, first.items ");
    expect((await find(healing)).items[0]).toBe(official);
    docs.delete("Compendium.legacy-book.items.Item.0");
    expect((await find(healing)).items[0]).toBe(srd);
    docs.delete(uuid);
    expect((await find(healing)).items[0]).toBe(extra);
    expect(index).toHaveBeenCalledTimes(1);
  });
  it("rejects revised and unverified automatic matches, including revised linked items", async () => {
    const { add, resolver, modules } = setup();
    modules.set("unknown", { publisher: "Wizards of the Coast" });
    add("unknown.items", new Document("Driftglobe", ""));
    add("dnd-dungeon-masters-guide.items", new Document("Driftglobe"));
    add("dnd-tashas-cauldron.items", new Document("Driftglobe", "2024"));
    add("world.items", new Document("Driftglobe", "2024"));
    const find = resolver("world.items,dnd-dungeon-masters-guide.items", true);
    expect((await find(missing)).items).toEqual([]);
    expect(isLegacyLink(new Document("Driftglobe", "2024"), "Item.x")).toBe(false);
    expect(isLegacyLink(new Document("Driftglobe", ""), "Compendium.dnd-dungeon-masters-guide.items.Item.x")).toBe(false);
  });
  it("only permits unmarked third-party exact matches by explicit GM configuration", async () => {
    const { add, resolver } = setup();
    const globe = new Document("Driftglobe", "");
    add("other.items", globe);
    expect((await resolver()(missing)).items).toEqual([]);
    expect((await resolver("other.items")(missing)).items[0]).toBe(globe);
  });
  it("requires opt-in, a verified edition, matching rarity and matching category for substitution", async () => {
    const { add, resolver } = setup();
    const gem = new Document("Gem");
    add("other.items", new Document("Unknown", ""), new Document("Rare", "2014", "rare"),
      new Document("Shield", "2014", "uncommon", "equipment", "shield"), gem);
    expect((await resolver("other.items")(missing)).items).toEqual([]);
    expect(await resolver("other.items", true)(missing)).toEqual({ name: "Driftglobe", items: [gem], equivalent: true });
  });
  it("keeps the 2014 protection subroll on a generic scroll and prefers a specific scroll", async () => {
    const { add, resolver } = setup();
    const draw = { table: "C", roll: 85, variant: 75 };
    expect(magicVariantFaces("C", 85)).toBe(100);
    expect(magicTargets("C", 87, 76)[0].creature).toBe("Plants");
    const generic = new Document("Scroll of Protection", "2014", "rare", "consumable", "scroll");
    add("other.items", generic);
    expect((await resolver("other.items")(draw)).displayName).toBe("Scroll of Protection (Fiends)");
    expect(generic.name).toBe("Scroll of Protection");
    const specific = new Document("Scroll of Protection from Fiends", "2014", "rare", "consumable", "scroll");
    add("other.items", generic, specific);
    expect((await resolver("other.items")(draw)).items[0]).toBe(specific);
  });
  it("never awards a partial bundle or substitutes another variant", async () => {
    const { resolver, docs } = setup();
    const draw = { table: "G", roll: 14, variant: 4 };
    const targets = magicTargets("G", 14, 4);
    expect(targets).toHaveLength(3);
    const find = resolver("", true);
    for ( const { id, name } of targets ) {
      expect((await find(draw)).items).toEqual([]);
      docs.set("Compendium.dnd5e.items.Item." + id, new Document(name));
    }
    expect((await find(draw)).items).toHaveLength(3);
  });
});
