/**
 * 0.25.0 — looting during a combat (user's decision, 2026-12-06, Ceddy's report). The pure rules (core/combat-loot.mjs), then the
 * GM side of a take on the fake Foundry of tests/fake-foundry.mjs: the world setting `combatLoot`, the Use an Object action spent through
 * the Core's turn budget (once per source and per turn, one free interaction for a ground pile), the forceable refusal, and the corpse kept for
 * the end-of-combat loot.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { installFakeFoundry, FakeActor, FakeCollection, documents, faults, chat, settings } from "./fake-foundry.mjs";
import { combatLootMode, lootableInCombat, takeCost, paidKey, reservedInCombat } from "../module/scripts/core/combat-loot.mjs";
import { isForceable } from "../module/scripts/core/force.mjs";
import { endLootSwitch } from "../module/scripts/core/end-loot.mjs";

installFakeFoundry();
const { registerTake, objectCost, spendObject } = await import("../module/scripts/runtime/take.mjs");
const { registerOperations } = await import("../module/scripts/runtime/operations.mjs");

describe("the rules", () => {
  it("an unknown setting value is the default: costs the action", () => {
    expect([combatLootMode("off"), combatLootMode("free"), combatLootMode(undefined), combatLootMode("x")]).toEqual(["off", "free", "action", "action"]);
  });

  it("corpses and containers open in combat unless the setting is off; merchants, pockets, zones never", () => {
    expect(["corpse", "container", "merchant", "pocket", "zone"].map(k => lootableInCombat("action", k))).toEqual([true, true, false, false, false]);
    expect(lootableInCombat("free", "corpse")).toBe(true);
    expect(lootableInCombat("off", "corpse")).toBe(false);
  });

  it("taking costs the action from a corpse or a chest, an interaction from a ground pile, nothing for someone not fighting", () => {
    expect(takeCost({ mode: "action", kind: "corpse", fighting: true })).toBe("action");
    expect(takeCost({ mode: "action", kind: "container", fighting: true })).toBe("action");
    expect(takeCost({ mode: "action", kind: "container", pile: true, fighting: true })).toBe("interaction");
    expect(takeCost({ mode: "action", kind: "corpse", fighting: false })).toBe(null);
    expect(takeCost({ mode: "free", kind: "corpse", fighting: true })).toBe(null);
  });

  it("paid once per combat, round, turn, character and source", () => {
    const combat = { id: "c", round: 2, turn: 1 };
    expect(paidKey(combat, "a", "s")).toBe("c:2:1:a:s");
    expect(paidKey(null, "a", "s")).toBe(null);
  });

  it("a corpse is reserved only with the end-of-combat loot on, in a started combat, owned by no player, not forced open", () => {
    const base = { endLootOn: true, inStartedCombat: true, playerOwned: false, released: false };
    expect(reservedInCombat(base)).toBe(true);
    expect([{ endLootOn: false }, { inStartedCombat: false }, { playerOwned: true }, { released: true }]
      .map(change => reservedInCombat({ ...base, ...change }))).toEqual([false, false, false, false]);
  });
});

/* ---- GM side ---- */

const GM = { id: "gm", isGM: true, name: "MJ", active: true, isSelf: true };
const alice = { id: "uA", isGM: false, name: "Alice", active: true };
const arrows = { _id: "fleches", name: "Flèche", type: "consumable", system: { quantity: 20, properties: ["gear"] } };
const budget = { issues: [], spent: [] };
/** Each test fights its own combat (what was paid is remembered by combat, round and turn). */
let combats = 0;

function fight({ looterFights=true }={}) {
  const where = { id: "s", name: "Scene", tokens: new FakeCollection(), regions: new FakeCollection(), grid: { size: 100, distance: 5 } };
  const dead = new FakeActor({ id: "mort", name: "Archer", type: "npc", items: [{ ...arrows }] });
  dead.statuses.add("dead");
  const pc = new FakeActor({ id: "pj", name: "Clerc", owners: ["uA"] });
  const flags = {};
  const token = (actor, x) => {
    const t = { id: `t-${actor.id}`, uuid: `Scene.s.Token.t-${actor.id}`, documentName: "Token", name: actor.name, parent: where, actor,
      flags: {}, getFlag: (scope, key) => flags[`${actor.id}.${key}`], setFlag: async (scope, key, v) => { flags[`${actor.id}.${key}`] = v; },
      _source: { x, y: 0, width: 1, height: 1, elevation: 0, level: null } };
    where.tokens.set(t.id, t);
    documents.set(t.uuid, t);
    return t;
  };
  const corpse = token(dead, 100), looter = token(pc, 0);
  const combatants = [{ tokenId: corpse.id, sceneId: "s" }, ...(looterFights ? [{ tokenId: looter.id, sceneId: "s" }] : [])];
  const combat = { id: `c${++combats}`, started: true, round: 1, turn: 0, combatants };
  game.combats = [combat];
  game.combat = combat;
  const take = (force=false) => CONFIG.queries["darsh-loot.take"](
    { source: { kind: "corpse", uuid: corpse.uuid }, looter: looter.uuid, itemIds: [], coins: false, quantities: undefined,
      ...(force ? { force: true } : {}) }, { user: alice });
  // One arrow at a time, so that two takes in a row both move something.
  const takeOne = (force=false) => CONFIG.queries["darsh-loot.take"](
    { source: { kind: "corpse", uuid: corpse.uuid }, looter: looter.uuid, itemIds: ["fleches"], coins: false, quantities: { fleches: 1 },
      ...(force ? { force: true } : {}) }, { user: alice });
  return { dead, pc, corpse, combat, looter, take, takeOne };
}

beforeAll(() => registerTake());
beforeEach(() => {
  documents.clear();
  faults.clear();
  chat.length = 0;
  game.users.splice(0, game.users.length, GM, alice);
  game.users.activeGM = GM;
  globalThis.canvas = {};
  delete CONFIG.Canvas;
  registerOperations();
  Object.assign(settings, { combatLoot: "action", reach: 5, whoLoots: "players", lootManage: true, corpseLoot: true });
  budget.issues = [];
  budget.spent = [];
  game.modules.get = id => ((id === "dnd5e-combat") ? { active: true, api: { budget: {
    issues: () => budget.issues, spend: async (actor, cost) => { budget.spent.push(`${actor.name}:${cost}`); return true; } } } } : null);
});
afterEach(() => {
  game.combats = [];
  game.combat = null;
  endLootSwitch.withdrawn = true;
});

describe("taking from a corpse in combat", () => {
  it("costs the Use an Object action once per turn for this corpse", async () => {
    const { dead, pc, combat, takeOne } = fight();
    await takeOne();
    await takeOne();
    expect([dead.count("Flèche"), pc.count("Flèche")]).toEqual([18, 2]);
    expect(budget.spent).toEqual(["Clerc:action"]);
    combat.turn = 1;   // a new turn: the next take pays again
    await takeOne();
    expect(budget.spent).toEqual(["Clerc:action", "Clerc:action"]);
  });

  it("free mode: nothing spent", async () => {
    settings.combatLoot = "free";
    const { pc, takeOne } = fight();
    await takeOne();
    expect(pc.count("Flèche")).toBe(1);
    expect(budget.spent).toEqual([]);
  });

  it("a character outside the combat pays nothing", async () => {
    const { pc, takeOne } = fight({ looterFights: false });
    await takeOne();
    expect(pc.count("Flèche")).toBe(1);
    expect(budget.spent).toEqual([]);
  });

  it("no action left: a refusal the player may force; forced, nothing is spent and the GM is told", async () => {
    budget.issues = ["noAction"];
    const { pc, takeOne } = fight();
    const refusal = await takeOne().catch(err => err);
    expect(isForceable(refusal?.message)).toBe(true);
    expect(pc.count("Flèche")).toBe(0);
    await takeOne(true);
    expect(pc.count("Flèche")).toBe(1);
    expect(budget.spent).toEqual([]);
    expect(chat.some(m => m.flags?.["darsh-loot"]?.forced)).toBe(true);
  });

  it("setting off: closed while the combat runs (forceable, as every refusal)", async () => {
    settings.combatLoot = "off";
    const { pc, takeOne } = fight();
    const refusal = await takeOne().catch(err => err);
    expect(isForceable(refusal?.message)).toBe(true);
    expect(pc.count("Flèche")).toBe(0);
  });

  it("with the end-of-combat loot on, a foe's corpse stays closed to players while its combat runs", async () => {
    endLootSwitch.withdrawn = false;
    const { pc, takeOne } = fight();
    const refusal = await takeOne().catch(err => err);
    expect(refusal?.message).toBe(game.i18n.localize("DLO.EndLoot.Held"));
    expect(pc.count("Flèche")).toBe(0);
  });

  it("the end-of-combat loot withdrawn (0.23.0, today's state): the corpse opens", async () => {
    const { pc, takeOne } = fight();
    await takeOne();
    expect(pc.count("Flèche")).toBe(1);
  });
});

describe("2014 object interactions", () => {
  it("shares one free interaction per turn and never grants it outside the actor’s turn", async () => {
    const { looter, combat } = fight();
    const first = objectCost(looter, true);
    expect(first.spend).toBe("interaction");
    await spendObject(first);
    expect(objectCost(looter, true).spend).toBe("action");
    expect(budget.spent).toEqual([]);
    combat.round++;
    budget.issues = ["notYourTurn"];
    expect(objectCost(looter, true).issue).toBe("notYourTurn");
    budget.issues = ["noAction"];
    expect(objectCost(looter, true).spend).toBe("interaction");
  });
  it("uses the bonus action for Fast Hands when the normal action is gone", async () => {
    const { looter, pc } = fight();
    const feat = { type: "feat", system: { identifier: "fast-hands", source: { rules: "2014" } } };
    pc.items.set("feat", feat);
    expect(objectCost(looter).spend).toBe("action");
    const api = game.modules.get("dnd5e-combat").api;
    api.budget.issues = (actor, cost) => cost === "action" ? ["noAction"] : [];
    game.modules.get = () => ({ active: true, api });
    const cost = objectCost(looter);
    expect(cost.spend).toBe("bonus");
    await spendObject(cost);
    expect(budget.spent).toEqual(["Clerc:bonus"]);
    feat.system.source.rules = "2024";
    expect(objectCost(looter).issue).toBe("noAction");
  });
});
