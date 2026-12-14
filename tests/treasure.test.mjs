import { describe, it, expect, vi, afterEach } from "vitest";
import {
  HOARDS, hoardExtras, hasTreasure, individualRow, pickRange, POCKETS, shortName, linkedItemUuid
} from "../module/scripts/core/treasure.mjs";

import { magicOptions } from "../module/scripts/core/legacy-magic.mjs";

describe("préférences de trésor", () => {
  it("aucune : ni Loup ni Vase", () => {
    expect(hasTreasure([])).toBe(false);
    expect(hasTreasure(undefined)).toBe(false);
  });
  it("Tous, Individuel ou un thème", () => {
    expect(hasTreasure(["any"])).toBe(true);
    expect(hasTreasure(new Set(["armaments", "individual"]))).toBe(true);
  });
});

describe("2014 individual treasure", () => {
  it("uses the CR and percentile, including mixed denominations", () => {
    expect(individualRow(0.125, 30)).toEqual({ cp: "5d6" });
    expect(individualRow(4, 31)).toEqual({ sp: "4d6" });
    expect(individualRow(5, 10)).toEqual({ cp: "4d6 * 100", ep: "1d6 * 10" });
    expect(individualRow(16, 75)).toEqual({ gp: "2d6 * 100", pp: "1d6 * 10" });
    expect(individualRow(30, 100)).toEqual({ gp: "1d6 * 1000", pp: "2d6 * 100" });
    expect(individualRow(undefined, 100)).toEqual({ pp: "1d6" });
    expect(hasTreasure([], "humanoid")).toBe(true);
    expect(hasTreasure([], "beast")).toBe(false);
  });
  it("covers every percentile", () => {
    for ( const cr of [0, 5, 11, 17] ) for ( let roll = 1; roll <= 100; roll++ ) {
      expect(Object.keys(individualRow(cr, roll)).length).toBeGreaterThan(0);
    }
  });
});

describe("poches", () => {
  it("4 chances sur 10 de rien, une babiole sur 10", () => {
    expect(pickRange(POCKETS, 3).items).toEqual([]);
    expect(pickRange(POCKETS, 7).items.map(i => i.id)).toEqual(["BnOCLuNWhVvzHLjl", "DNOSEAvF4Oh1DlWy"]);
    expect(pickRange(POCKETS, 10).trinket).toBe(true);
  });
  it("chaque valeur du d10 a sa ligne, et une seule", () => {
    for ( let n = 1; n <= 10; n++ ) expect(POCKETS.filter(r => n >= r.range[0] && n <= r.range[1]).length, String(n)).toBe(1);
  });
  it("identifiants de 16 caractères", () => {
    for ( const row of POCKETS ) for ( const i of row.items ) expect(i.id).toMatch(/^[A-Za-z0-9]{16}$/);
  });
});

describe("résultats de table en texte", () => {
  it("nom court", () => {
    expect(shortName("Hematite (gray black)")).toBe("Hematite");
    expect(shortName("<p>Silver ewer</p>")).toBe("Silver ewer");
    expect(shortName("(tout entre parenthèses)")).toBe("(tout entre parenthèses)");
  });
  it("lien vers un objet", () => {
    expect(linkedItemUuid("@UUID[Compendium.dnd5e.items.Item.BnOCLuNWhVvzHLjl]{Torch}"))
      .toBe("Compendium.dnd5e.items.Item.BnOCLuNWhVvzHLjl");
    expect(linkedItemUuid("@UUID[Compendium.x.equipment.Item.dmgRingOfResista.Activity.abc]{Ring}")).toBeNull();
    expect(linkedItemUuid("Un simple texte")).toBeNull();
  });
});


describe("2014 hoards with optional SRD rewards", () => {
  it("uses multiple currencies at each tier", () => {
    expect(HOARDS[0].coins).toEqual({ cp: "6d6 * 100", sp: "3d6 * 100", gp: "2d6 * 10" });
    expect(HOARDS[17].coins).toEqual({ gp: "12d6 * 1000", pp: "8d6 * 1000" });
  });
  it("covers all hoard percentiles, with independent draws on paired tables", () => {
    for ( const [cr, empty] of [[0, 6], [5, 4], [11, 3], [17, 2]] ) {
      for ( let roll = 1; roll <= 100; roll++ ) {
        const { valuable, magic } = hoardExtras(cr, roll);
        expect(!!valuable).toBe(roll > empty);
        for ( const [letter] of magic ) expect(letter).toMatch(/^[A-I]$/);
      }
    }
    expect(hoardExtras(0, 86)).toEqual({ valuable: { kind: "Art", value: 25, dice: "2d4" }, magic: [["F", "1d4"]] });
    expect(hoardExtras(5, 99).valuable.value).toBe(100);
    expect(hoardExtras(11, 16).magic).toEqual([["A", "1d4"], ["B", "1d6"]]);
    expect(hoardExtras(11, 82).magic).toEqual([["F"], ["G", "1d4"]]);
    expect(hoardExtras(17, 100)).toEqual({ valuable: { kind: "Gem", value: 5000, dice: "1d8" }, magic: [["I", "1d4"]] });
  });
  it("maps d100 to 2014 SRD IDs without rerolling unavailable results", () => {
    const counts = [..."ABCDEFGHI"].map(letter => {
      let mapped = 0;
      for ( let roll = 1; roll <= 100; roll++ ) {
        const ids = magicOptions(letter, roll);
        for ( const id of ids.flat() ) expect(id).toMatch(/^[A-Za-z0-9]{16}$/);
        if ( ids.length ) mapped++;
      }
      return mapped;
    });
    expect(counts).toEqual([99, 89, 88, 87, 100, 85, 96, 97, 88]);
    expect(magicOptions("G", 14)[3]).toHaveLength(3);
    expect(magicOptions("I", 76)).toHaveLength(12);
    expect(magicOptions("A", 100)).toEqual([]);
  });
});

describe("2014 equipment pack", () => {
  afterEach(() => vi.unstubAllGlobals());
  function setup(results) {
    const game = { users: [{ isGM: true, id: "gm" }, { isGM: false, id: "player" }],
      items: { fromCompendium: i => ({ name: i.name }) },
      i18n: { localize: key => key, format: (key, { rolls }) => rolls } };
    vi.stubGlobal("game", game);
    vi.stubGlobal("foundry", { utils: { mergeObject: Object.assign, escapeHTML: String } });
    class Item { name = "Potion"; }
    vi.stubGlobal("Item", Item);
    const resolve = vi.fn(async () => new Item());
    const whisper = vi.fn();
    vi.stubGlobal("ChatMessage", { implementation: { create: whisper } });
    vi.stubGlobal("fromUuid", resolve);
    vi.stubGlobal("Roll", class { async evaluate() { return { total: results.shift() }; } });
    const actor = { name: "Chest", system: { currency: { sp: 20 } }, createEmbeddedDocuments: vi.fn(), update: vi.fn() };
    const chest = { system: { hoard: "0", theme: "relics" }, update: vi.fn() };
    return { actor, chest, resolve, whisper };
  }
  it("draws a potion and a stack of gems without requiring paid books", async () => {
    const { rollContainer } = await import("../module/scripts/adapter/treasure.mjs");
    const { actor, chest, resolve } = setup([2000, 1200, 80, 37, 6, 1, 1]);
    const result = await rollContainer(chest, actor);
    expect(resolve).toHaveBeenCalledWith("Compendium.dnd5e.items.Item.ytlsBjYsZ7OBSEBs");
    expect(result.items).toEqual(["DLO.Tables.Gem", "Potion"]);
    expect(actor.createEmbeddedDocuments.mock.calls[0][1][0].system).toEqual({
      quantity: 6, price: { value: 10, denomination: "gp" }
    });
    expect(actor.update).toHaveBeenCalledWith({ "system.currency": expect.objectContaining({ cp: 2000, sp: 1220, gp: 80 }) });
  });
  it("keeps unresolved rolls for the GM and whispers no player", async () => {
    const { rollContainer } = await import("../module/scripts/adapter/treasure.mjs");
    const { actor, chest, whisper } = setup([2000, 1200, 80, 37, 6, 1, 100]);
    const result = await rollContainer(chest, actor);
    expect(result.pendingMagic).toEqual([{ table: "A", roll: 100, variant: null, name: "Driftglobe" }]);
    expect(chest.update).toHaveBeenCalledWith({ "system.rolled": true, "flags.darsh-loot.pendingMagic": result.pendingMagic });
    expect(whisper).toHaveBeenCalledWith({ whisper: ["gm"], content: expect.stringContaining("A 100") });
  });
  it("reports opt-in substitutions to GMs, including the original name", async () => {
    const { rollContainer } = await import("../module/scripts/adapter/treasure.mjs");
    const { actor, chest, whisper, resolve } = setup([2000, 1200, 80, 37, 6, 1, 100]);
    const gem = Object.assign(new Item(), { name: "Gem", type: "equipment",
      system: { source: { rules: "2014" }, rarity: "uncommon", type: { value: "trinket" } } });
    game.settings = { get: (_, key) => key === "treasurePacks" ? "other.items" : true };
    game.packs = new Map([["other.items", { documentName: "Item", getIndex: async () => [{ ...gem, _id: "gem" }] }]]);
    resolve.mockResolvedValueOnce(gem);
    const result = await rollContainer(chest, actor);
    expect(result.substitutions[0]).toMatchObject({ name: "Driftglobe", replacement: "Gem" });
    expect(whisper).toHaveBeenCalledWith({ whisper: ["gm"], content: expect.stringContaining("Driftglobe → Gem") });
  });
  it("resolves a GM-mapped table before the fallback", async () => {
    const { rollContainer } = await import("../module/scripts/adapter/treasure.mjs");
    const { actor, chest, resolve, whisper } = setup([2000, 1200, 80, 37, 6, 1, 100]);
    chest.getFlag = () => ({ A: "RollTable.custom" });
    resolve.mockResolvedValueOnce({ results: [{ range: [100, 100], documentUuid: "Item.custom" }] });
    const result = await rollContainer(chest, actor);
    expect(resolve).toHaveBeenCalledWith("Item.custom");
    expect(result.items).toEqual(["DLO.Tables.Gem", "Potion"]);
    expect(whisper).not.toHaveBeenCalled();
  });
});
