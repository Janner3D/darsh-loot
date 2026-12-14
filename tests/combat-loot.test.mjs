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
const { objectInteractions, registerObjectInteractions, markSet, afterSet, markDoor, afterDoor } = await import("../module/scripts/runtime/object-interactions.mjs");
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
  const combat = { id: `c${++combats}`, started: true, round: 1, turn: 0, combatants,
    getFlag: (scope, key) => flags[`${scope}.${key}`], setFlag: async (scope, key, value) => { flags[`${scope}.${key}`] = value; } };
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

describe("GM object-interaction service", () => {
  const query = (token, op, user=alice) => CONFIG.queries["darsh-loot.objectInteraction"]({ token: token.uuid, op }, { user });
  const active = () => {
    const state = fight();
    state.combat.combatant = { id: "active", token: state.looter };
    state.pc.isOwner = true;
    return state;
  };
  beforeAll(() => registerObjectInteractions());

  it("serializes competing requests and keeps the payment through GM handoff and initiative edits", async () => {
    const { combat, looter } = active();
    expect(await objectInteractions.preview(looter)).toEqual({ ok: true, cost: "interaction" });
    const moves = await Promise.all([query(looter, "spend"), query(looter, "spend")]);
    expect(moves.map(r => r.cost)).toEqual(["interaction", "action"]);
    expect(budget.spent).toEqual(["Clerc:action"]);
    game.combat = { ...combat, turn: 2 };
    game.combats = [game.combat];
    expect((await query(looter, "preview")).cost).toBe("action");
    await game.combat.setFlag("dnd5e-combat", "turnInARow", { round: 1, turn: 2, n: 1 });
    expect((await query(looter, "preview")).cost).toBe("interaction");
    expect(budget.spent).toHaveLength(1);
  });

  it("requires ownership, active GM authority and a legal turn, with a GM-only correction", async () => {
    const { looter, corpse, takeOne } = active();
    await expect(query(corpse, "spend")).rejects.toThrow("PasAToi");
    await expect(query(looter, "reset")).rejects.toThrow("PasAToi");
    await expect(query(looter, "force")).rejects.toThrow("Introuvable");
    game.users.activeGM = { isSelf: false };
    await expect(query(looter, "spend")).rejects.toThrow("MJSeul");
    game.users.activeGM = GM;
    game.combat.combatant.tokenId = corpse.id;
    expect(await query(looter, "spend")).toEqual({ ok: false, issue: "notYourTurn" });
    game.combat.combatant.tokenId = looter.id;
    budget.issues = ["notYourTurn"];
    expect(await query(looter, "spend")).toEqual({ ok: false, issue: "notYourTurn" });
    budget.issues = [];
    await query(looter, "spend");
    await takeOne();
    expect((await objectInteractions.reset(looter.uuid)).cost).toBe("interaction");
    await takeOne();
    expect(budget.spent).toEqual(["Clerc:action"]);
  });

  it("ignores failed lock attempts, counts a successful Core key use, and stays free outside combat", async () => {
    const { looter, combat } = active();
    const attempt = outcome => Hooks.callAll("dnd5e-combat.lockAttempt", { token: looter, method: "key", outcome });
    attempt("failure");
    expect((await query(looter, "preview")).cost).toBe("interaction");
    attempt("success");
    expect((await query(looter, "preview")).cost).toBe("action");
    combat.started = false;
    expect(await query(looter, "spend")).toEqual({ ok: true, cost: null });
    expect(budget.spent).toHaveLength(0);
  });

  it("only tracks a confirmed manual set switch, excluding equipment, layout seeding and automatic summons", async () => {
    const { looter, pc } = active();
    const get = game.modules.get;
    game.modules.get = id => id === "darsh-dnd-ui" ? { active: true } : get(id);
    const weapons = { active: 0, sets: [["Item.one", null], ["Item.two", null]] };
    pc.getFlag = () => ({ weapons });
    const diff = changes => ({ flags: { "darsh-dnd-ui": { layout: { weapons: changes } } } });
    for ( const change of [{ active: 0 }, { active: 1, sets: [] }, { active: 1, wield: "spell" }, { equipped: true }] ) {
      const options = {};
      markSet(pc, diff(change), options);
      expect(options).toEqual({});
    }
    const options = {};
    const changes = diff({ active: 1, sets: weapons.sets, wield: null });
    markSet(pc, changes, options);
    weapons.active = 1;
    await afterSet(pc, changes, options, "unknown");
    expect(objectCost(looter, true).spend).toBe("interaction");
    await afterSet(pc, changes, options, alice.id);
    expect(objectCost(looter, true).spend).toBe("action");
  });

  it("requires a marked, nearby, same-turn, player-initiated door update and exactly one controlled token", async () => {
    const { looter } = active();
    const wall = { uuid: "Wall.a", documentName: "Wall", parent: looter.parent, door: 1, ds: 0,
      c: [100, 0, 100, 100], object: { doorControl: { getBounds: () => ({ contains: () => true }) } } };
    CONST.WALL_DOOR_STATES = { OPEN: 1, CLOSED: 0 };
    const changes = { ds: 1 };
    const options = {};
    const pointer = { x: 1, y: 1, time: Date.now() };
    canvas.tokens = { controlled: [{ document: looter }, { document: looter }] };
    const previous = game.user;
    try {
      game.user = alice;
      markDoor(wall, changes, options, pointer);
      expect(options).toEqual({});
      canvas.tokens.controlled.pop();
      markDoor(wall, changes, options, null);
      expect(options).toEqual({});
      markDoor(wall, changes, options, pointer);
    } finally { game.user = previous; }
    wall.ds = 1;
    await afterDoor(wall, changes, {}, alice.id);
    await afterDoor(wall, changes, options, GM.id);
    await afterDoor({ ...wall, c: [500, 0, 500, 100] }, changes, options, alice.id);
    expect(objectCost(looter, true).spend).toBe("interaction");
    await afterDoor(wall, changes, options, alice.id);
    expect(objectCost(looter, true).spend).toBe("action");
  });
});
