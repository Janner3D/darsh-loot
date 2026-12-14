import { describe, it, expect } from "vitest";
import { valueBonus, weightBonus, theftDC, difficultyOf, priceInGp, purseInGp, stolenFlag, pickpocketMode, stealMenuState, purseHandful, pickRandom, nextStolenMark } from "../module/scripts/core/theft.mjs";

describe("majorations", () => {
  it("valeur", () => {
    expect(valueBonus(0)).toBe(0);
    expect(valueBonus(9.99)).toBe(0);
    expect(valueBonus(10)).toBe(2);
    expect(valueBonus(100)).toBe(5);
    expect(valueBonus(1000)).toBe(10);
  });
  it("poids : au-delà de 15 lb, impossible", () => {
    expect(weightBonus(1)).toBe(0);
    expect(weightBonus(3)).toBe(2);
    expect(weightBonus(15)).toBe(5);
    expect(weightBonus(15.5)).toBeNull();
  });
});

describe("DD du vol", () => {
  it("Perception passive, au moins 10, plus valeur et poids", () => {
    expect(theftDC({ perception: 12, value: 5, weight: 0.5 })).toBe(12);
    expect(theftDC({ perception: 8, value: 5, weight: 0.5 })).toBe(10);
    expect(theftDC({ perception: 13, value: 150, weight: 3 })).toBe(20);
  });
  it("porté ou trop lourd : impossible", () => {
    expect(theftDC({ perception: 10, value: 10, weight: 1, equipped: true })).toBeNull();
    expect(theftDC({ perception: 10, value: 10, weight: 20 })).toBeNull();
  });
});

describe("difficulté montrée", () => {
  it("d'après ce que l'objet ajoute, plus la vigilance", () => {
    expect(difficultyOf({ value: 1, weight: 0.1 })).toBe("easy");
    expect(difficultyOf({ value: 20, weight: 3 })).toBe("medium");
    expect(difficultyOf({ value: 200, weight: 3 })).toBe("hard");
    expect(difficultyOf({ value: 5000, weight: 1 })).toBe("veryHard");
    expect(difficultyOf({ value: 1, weight: 0.1, alert: true })).toBe("hard");
  });
});

describe("valeurs", () => {
  const conv = { pp: 0.1, gp: 1, ep: 2, sp: 10, cp: 100 };
  it("prix en po", () => {
    expect(priceInGp(5, conv.sp)).toBe(0.5);
    expect(priceInGp(2, conv.pp)).toBe(20);
  });
  it("bourse en po", () => {
    expect(purseInGp({ gp: 3, sp: 5, cp: 50, pp: 1 }, conv)).toBeCloseTo(14);
  });
  it("drapeau d'objet volé", () => {
    expect(stolenFlag({ from: "Bandit", place: "Keep", time: 5 })).toEqual({ from: "Bandit", fromUuid: null, place: "Keep", time: 5 });
  });
});


describe("réglage du vol à la tire (issue #5)", () => {
  it("mode : une valeur inconnue vaut « activé »", () => {
    expect(pickpocketMode("off")).toBe("off");
    expect(pickpocketMode("approval")).toBe("approval");
    expect(pickpocketMode(undefined)).toBe("on");
    expect(pickpocketMode("n'importe quoi")).toBe("on");
  });
  it("entrée du menu : coupé = absente, en combat = visible avec sa raison", () => {
    expect(stealMenuState({ mode: "off", inCombat: false })).toBe("hidden");
    expect(stealMenuState({ mode: "off", inCombat: true })).toBe("hidden");
    expect(stealMenuState({ mode: "on", inCombat: true })).toBe("combat");
    expect(stealMenuState({ mode: "approval", inCombat: false })).toBe("ok");
    expect(stealMenuState({ mode: "on", inCombat: false })).toBe("ok");
  });
});

describe("vol par un PNJ (issue #5)", () => {
  it("poignée : un pourcentage de chaque pièce, arrondi en dessous", () => {
    expect(purseHandful({ gp: 25, sp: 9, cp: 0 }, 20)).toEqual({ gp: 5, sp: 1 });
    expect(purseHandful({ gp: 3 }, 10)).toEqual({});
    expect(purseHandful({ gp: 10 }, 150)).toEqual({ gp: 10 });
    expect(purseHandful(null, 40)).toEqual({});
  });
  it("au hasard : seulement un objet possible et pas encore tenté", () => {
    const entries = [{ id: "a", possible: false, tried: false }, { id: "b", possible: true, tried: true },
      { id: "c", possible: true, tried: false }, { id: "coins", possible: true, tried: false }];
    expect(pickRandom(entries, 0)).toBe("c");
    expect(pickRandom(entries, 0.99)).toBe("coins");
    expect(pickRandom(entries.slice(0, 2), 0.5)).toBeNull();
    expect(pickRandom([], 0.5)).toBeNull();
  });
  it("marque : un objet rendu à sa victime redevient honnête, même repris en volant", () => {
    const mine = { from: "Clerc", fromUuid: "Actor.clerc" };
    const thief = { from: "Bandit", fromUuid: "Actor.bandit" };
    expect(nextStolenMark(mine, null, "Actor.clerc")).toBeNull();
    expect(nextStolenMark(mine, thief, "Actor.clerc")).toBeNull();
    expect(nextStolenMark(mine, null, "Actor.autre")).toEqual(mine);
    expect(nextStolenMark(null, thief, "Actor.clerc")).toEqual(thief);
    expect(nextStolenMark(mine, thief, "Actor.autre")).toEqual(thief);
    expect(nextStolenMark(null, null, "Actor.clerc")).toBeNull();
  });
});

it("uses a native Wisdom check and protects the victim on an active tie", async () => {
  const { installFakeFoundry } = await import("./fake-foundry.mjs");
  installFakeFoundry();
  const { stealDC } = await import("../module/scripts/adapter/theft.mjs");
  const actor = {
    getFlag: () => true, system: { skills: { prc: { passive: 12 } } },
    items: new Map([["p", { type: "loot", system: { weight: { value: 0 }, quantity: 1 } }]]),
    rollSkill: async (data, dialog, message) => {
      expect(data).toEqual({ skill: "prc", ability: "wis" });
      expect(message.create).toBe(false);
      return [{ total: 14 }];
    }
  };
  expect(await stealDC(actor, "p")).toBe(15);
  actor.getFlag = () => false;
  expect(await stealDC(actor, "p")).toBe(12);
});
