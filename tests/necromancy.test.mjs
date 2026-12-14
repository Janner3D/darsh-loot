import { describe, it, expect } from "vitest";
import { CONTROL_SECONDS, canRenew, expiredControl, lethalTarget, riseDue, renewalLimit, UNDEAD, UNDEAD_PACK, raisingLimit, RAISING_SPELLS, canAnimate, undeadKindOf, feetToSceneUnits, SPELL_RANGE_FT } from "../module/scripts/core/necromancy.mjs";

describe("nécromancie", () => {
  it("un humanoïde Petit ou Moyen", () => {
    expect(canAnimate({ type: "humanoid", size: "med" })).toBe(true);
    expect(canAnimate({ type: "humanoid", size: "sm" })).toBe(true);
  });
  it("ni un grand humanoïde, ni une bête", () => {
    expect(canAnimate({ type: "humanoid", size: "lg" })).toBe(false);
    expect(canAnimate({ type: "beast", size: "med" })).toBe(false);
    expect(canAnimate({ type: undefined, size: "med" })).toBe(false);
  });
  it("identifiants du Monster Manual", () => {
    for ( const id of Object.values(UNDEAD) ) expect(id).toMatch(/^[A-Za-z0-9]{16}$/);
  });
  it("portée en unités de scène", () => {
    expect(feetToSceneUnits(SPELL_RANGE_FT, "ft")).toBe(10);
    expect(feetToSceneUnits(SPELL_RANGE_FT, undefined)).toBe(10);
    expect(feetToSceneUnits(SPELL_RANGE_FT, "m")).toBeCloseTo(3);
    // Ce que le MJ a tapé, sans casse ni accents (« mètres » d'une scène française).
    expect(feetToSceneUnits(SPELL_RANGE_FT, "Mètres")).toBeCloseTo(3);
    expect(feetToSceneUnits(SPELL_RANGE_FT, " Meters ")).toBeCloseTo(3);
  });
});

describe("nécromancie par le sort (moteur §118)", () => {
  it("Animation des morts : humanoïde Petit ou Moyen ; Doigt de mort : humanoïde de toute taille", () => {
    expect(canAnimate({ type: "humanoid", size: "med" }, "animate-dead")).toBe(true);
    expect(canAnimate({ type: "humanoid", size: "lg" }, "animate-dead")).toBe(false);
    expect(canAnimate({ type: "humanoid", size: "lg" }, "finger-of-death")).toBe(true);
    expect(canAnimate({ type: "beast", size: "med" }, "finger-of-death")).toBe(false);
    expect(canAnimate({ type: "humanoid", size: "med" }, "fireball")).toBe(false);
  });
  it("portées : 10 ft, et aucune limite pour Doigt de mort", () => {
    expect(RAISING_SPELLS["animate-dead"].rangeFt).toBe(SPELL_RANGE_FT);
    expect(RAISING_SPELLS["finger-of-death"].rangeFt).toBeNull();
  });
  it("le mort-vivant se lit dans le profil d'invocation choisi", () => {
    expect(undeadKindOf("animate-dead", { name: "Skeleton (bones)", uuid: "Compendium.dnd-players-handbook.actors.Actor.phbmobSkeleton00" })).toBe("skeleton");
    expect(undeadKindOf("animate-dead", { name: "Zombi (cadavre)", uuid: "Compendium.dnd-players-handbook.actors.Actor.phbmobZombie0000" })).toBe("zombie");
    // Nom traduit et acteur inconnu : le nom anglais seul ne suffit plus — rien.
    expect(undeadKindOf("animate-dead", { name: "Squelette", uuid: "Actor.abc" })).toBeNull();
    expect(undeadKindOf("finger-of-death", null)).toBe("zombie");
    expect(undeadKindOf("fireball", { name: "Zombie" })).toBeNull();
  });
});

describe("identifiant d'un sort : celui que le moteur reconnaît", () => {
  const withEngine = async api => {
    globalThis.game = { modules: { get: id => ((id === "dnd5e-combat") ? api : null) } };
    return (await import("../module/scripts/adapter/engine.mjs")).engineIdentifier;
  };
  const handMade = { system: { identifier: "animation-des-morts" } };

  it("le moteur actif répond : un sort créé à la main en français est reconnu", async () => {
    const identify = await withEngine({ active: true, api: { content: { identifierOf: () => ({ id: "animate-dead", from: "compendium" }) } } });
    expect(identify(handMade)).toBe("animate-dead");
    expect(RAISING_SPELLS[identify(handMade)]).toBeTruthy();
  });

  it("sans moteur, moteur inactif, API absente ou qui échoue : l'identifiant de l'item", async () => {
    expect((await withEngine(null))(handMade)).toBe("animation-des-morts");
    expect((await withEngine({ active: false, api: { content: { identifierOf: () => ({ id: "x" }) } } }))(handMade)).toBe("animation-des-morts");
    expect((await withEngine({ active: true, api: {} }))(handMade)).toBe("animation-des-morts");
    expect((await withEngine({ active: true, api: { content: { identifierOf: () => { throw new Error("boom"); } } } }))(handMade)).toBe("animation-des-morts");
    expect((await withEngine({ active: true, api: { content: { identifierOf: () => null } } }))(handMade)).toBe("animation-des-morts");
    expect((await withEngine(null))(null)).toBe("");
  });
});

it("resolves localized legacy SRD profiles by id without a premium pack", () => {
  expect(UNDEAD_PACK).toBe("dnd5e.monsters");
  expect(undeadKindOf("animate-dead", { uuid: "Compendium.dnd5e.monsters.Actor.nU8GN8La8DCt8SDb", name: "Squelette" })).toBe("skeleton");
  expect(undeadKindOf("animate-dead", { uuid: "Compendium.dnd5e.monsters.Actor.NAISFPoNNgUCsEyW" })).toBe("zombie");
});
it("limits the number raised per casting, including upcasts", () => {
  expect([undefined, 3, 4, 5, 9].map(level => raisingLimit("animate-dead", level))).toEqual([1, 1, 3, 5, 13]);
  expect(raisingLimit("finger-of-death", 9)).toBe(1);
  expect(raisingLimit("other", 9)).toBe(0);
});

describe("Animate Dead control", () => {
  const mark = { spell: "animate-dead", by: "caster", until: CONTROL_SECONDS, grants: ["owner", "changed"] };
  it("uses 24 hours, only the caster, and four plus two per extra level", () => {
    expect(CONTROL_SECONDS).toBe(86400);
    expect(canRenew(mark, "caster", 86399)).toBe(true);
    expect(canRenew(mark, "caster", 86400)).toBe(false);
    expect(canRenew(mark, "someone", 15)).toBe(false);
    expect(canRenew({ ...mark, expired: true }, "caster", 15)).toBe(false);
    expect([3, 4, 9].map(renewalLimit)).toEqual([4, 6, 16]);
  });
  it("respects unrelated permissions, a changed grant and permanent undead", () => {
    const ownership = { owner: 3, changed: 2, unrelated: 3 };
    expect(expiredControl(mark, 86399, ownership, 3)).toBeNull();
    expect(expiredControl(mark, 86400, ownership, 3)).toEqual(["owner"]);
    expect(expiredControl({ ...mark, spell: "finger-of-death" }, 86401, ownership, 3)).toBeNull();
  });
});

describe("Finger of Death", () => {
  const entry = { at: "applyDamage", token: "t", actor: "a", before: { value: 7 }, after: { value: 0 } };
  const result = { id: "r", source: "caster", step: "done", log: [entry], targets: [{ token: "t", actor: "a", damage: { applied: 7 } }] };
  it("requires a completed direct killing blow to a real target", () => {
    expect(lethalTarget(result)).toBe(entry);
    expect(lethalTarget({ ...result, step: "undone" })).toBeNull();
    for ( const override of [{ kind: "retaliation" }, { before: { value: 0 } }, { after: { value: 1 } }, { actor: "other" }] ) {
      expect(lethalTarget({ ...result, log: [{ ...entry, ...override }] })).toBeNull();
    }
  });
  it("waits until the caster’s next turn, including extra turns, or a round of world time outside combat", () => {
    const job = { combat: "c", casterId: "caster", round: 1, turn: 2, time: 15 };
    const combat = { id: "c", started: true, round: 1, turn: 2, combatant: { tokenId: "caster" } };
    expect(riseDue(job, combat, 300)).toBe(false);
    expect(riseDue(job, combat, 15, 1)).toBe(true);
    expect(riseDue(job, { ...combat, round: 2, combatant: { tokenId: "other" } }, 300)).toBe(false);
    expect(riseDue(job, { ...combat, round: 2 }, 21)).toBe(true);
    expect(riseDue(job, null, 20)).toBe(false);
    expect(riseDue(job, null, 21)).toBe(true);
  });
});
