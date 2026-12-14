import { describe, it, expect, vi, afterEach } from "vitest";
import {
  HOARDS, RARITY, rarityFor, themeFor, hasTreasure, individualRow, splitValue, shapeTreasure, toCoins, pickRange, POCKETS, shortName, linkedItemUuid
} from "../module/scripts/core/treasure.mjs";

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

describe("forme du trésor", () => {
  it("découpe gloutonne", () => {
    expect(splitValue(73, [50, 10])).toEqual({ pieces: [{ value: 50, count: 1 }, { value: 10, count: 2 }], rest: 3 });
    expect(splitValue(7, [10])).toEqual({ pieces: [], rest: 7 });
  });
  it("Tous, Armement : des pièces", () => {
    expect(shapeTreasure(11, "gp", ["any"])).toEqual({ coins: { gp: 11 }, gems: [], art: [] });
    expect(shapeTreasure(11, "gp", ["armaments", "individual"])).toEqual({ coins: { gp: 11 }, gems: [], art: [] });
  });
  it("Arcanes : des gemmes, le reste en pièces", () => {
    expect(shapeTreasure(13, "gp", ["arcana"])).toEqual({ coins: { gp: 3 }, gems: [{ value: 10, count: 1 }], art: [] });
  });
  it("Reliques : un objet d'art dès 25 po", () => {
    expect(shapeTreasure(12, "gp", ["relics"]).art).toEqual([]);
    expect(shapeTreasure(90, "gp", ["individual", "relics"])).toEqual({ coins: { gp: 15 }, gems: [], art: [{ value: 25, count: 3 }] });
  });
  it("Arcanes et Reliques : moitié-moitié", () => {
    const s = shapeTreasure(60, "gp", ["arcana", "relics"]);
    expect(s.gems).toEqual([{ value: 10, count: 3 }]);
    expect(s.art).toEqual([{ value: 25, count: 1 }]);
    expect(s.coins).toEqual({ gp: 5 });
  });
  it("les lignes en pp restent en pp", () => {
    expect(shapeTreasure(110, "pp", ["any"])).toEqual({ coins: { pp: 110, gp: 0 }, gems: [], art: [] });
    expect(toCoins(1105, "pp")).toEqual({ pp: 110, gp: 5 });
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
  it("limits random item rarity by tier", () => {
    expect(rarityFor(0, 1)).toBe("common");
    expect(rarityFor(0, 100)).toBe("uncommon");
    expect(rarityFor(5, 100)).toBe("rare");
    expect(rarityFor(11, 100)).toBe("veryRare");
    expect(rarityFor(17, 100)).toBe("legendary");
  });
  it("chaque tranche couvre le d100 jusqu'à 100", () => {
    for ( const rows of Object.values(RARITY) ) expect(rows.at(-1)[0]).toBe(100);
  });
  it("thème : celui du coffre, ou 1d4 pour « Tous »", () => {
    expect(themeFor("relics", 1)).toBe("relics");
    expect(themeFor("any", 1)).toBe("arcana");
    expect(themeFor("any", 4)).toBe("relics");
    expect(themeFor("individual", 2)).toBe("armaments");
  });
});

describe("2014 equipment pack", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("draws an SRD item and values the extra treasure without requiring paid books", async () => {
    const { rollContainer } = await import("../module/scripts/adapter/treasure.mjs");
    const pack = { getIndex: async () => [{ _id: "ytlsBjYsZ7OBSEBs", type: "consumable", system: { rarity: "common" } }] };
    const game = { packs: new Map([["dnd5e.items", pack]]), items: { fromCompendium: i => ({ name: i.name }) },
      i18n: { localize: key => key } };
    vi.stubGlobal("game", game);
    vi.stubGlobal("foundry", { utils: { mergeObject: Object.assign } });
    class Item { name = "Potion"; }
    vi.stubGlobal("Item", Item);
    const resolve = vi.fn(async () => new Item());
    vi.stubGlobal("fromUuid", resolve);
    const results = [2000, 1200, 80, 60, 1, 2, 10, 1];
    vi.stubGlobal("Roll", class { async evaluate() { return { total: results.shift() }; } });
    const actor = { system: { currency: { sp: 20 } }, createEmbeddedDocuments: vi.fn(), update: vi.fn() };
    const chest = { system: { hoard: "0", theme: "arcana" }, update: vi.fn() };
    const result = await rollContainer(chest, actor);
    expect(resolve).toHaveBeenCalledWith("Compendium.dnd5e.items.Item.ytlsBjYsZ7OBSEBs");
    expect(result.items).toEqual(["DLO.Tables.Gem", "DLO.Tables.Gem", "Potion"]);
    expect(actor.update).toHaveBeenCalledWith({ "system.currency": expect.objectContaining({ cp: 2000, sp: 1220, gp: 80 }) });
  });
});
