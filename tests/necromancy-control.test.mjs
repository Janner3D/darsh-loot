import { beforeAll, expect, it, vi } from "vitest";
import { installFakeFoundry, FakeActor, FakeCollection, documents } from "./fake-foundry.mjs";

installFakeFoundry();
const events = new Map();
vi.mock("../module/scripts/runtime/router.mjs", () => ({
  route: (event, name, fn) => events.set(event, fn), routeClaim: (event, name, fn) => events.set(event, fn)
}));
const { registerNecromancy, registerNecromancyInit } = await import("../module/scripts/runtime/necromancy.mjs");
const scope = "darsh-loot";
const actor = new FakeActor({ id: "mage", name: "Mage", owners: ["player"] });
const tokens = new FakeCollection();
const scene = { id: "s", tokens, grid: { size: 100, distance: 5, units: "ft" } };
function token(id, who, x=0) {
  const doc = { id, actor: who, uuid: "Scene.s.Token." + id, parent: scene, _source: { x, y: 0, width: 1, height: 1 } };
  documents.set(doc.uuid, doc);
  tokens.set(id, doc);
  return doc;
}
const caster = token("mage", actor);
const servant = new FakeActor({ id: "undead", name: "Undead", type: "npc" });
const target = token("raised", servant, 100);
const marker = { by: actor.uuid, spell: "animate-dead", until: 86400, grants: ["player"] };

beforeAll(() => {
  game.users.activeGM = { isSelf: true };
  game.actors = new FakeCollection([[actor.id, actor], [servant.id, servant]]);
  game.combats = new FakeCollection();
  CONST.DOCUMENT_OWNERSHIP_LEVELS = { NONE: 0, OWNER: 3 };
  registerNecromancyInit();
  registerNecromancy();
});

it("native Reassert Control utility renews the existing creature and expires only its granted ownership", async () => {
  servant.ownership = { player: 3, other: 3 };
  await servant.setFlag(scope, "raised", marker);
  game.user.targets = new Set([{ document: target }]);
  const activity = { type: "utility", item: { system: { identifier: "animate-dead", level: 3 } }, getUsageToken: () => caster };
  game.time.worldTime = 100;
  await events.get("dnd5e.postUseActivity")(activity, { scaling: 0 });
  expect(servant.getFlag(scope, "raised").until).toBe(86500);
  game.time.worldTime = 86400;
  await events.get("updateWorldTime")();
  expect(servant.ownership.player).toBe(3);
  game.time.worldTime = 86500;
  await events.get("updateWorldTime")();
  expect(servant.ownership).toEqual({ player: 0, other: 3 });
  expect(servant.getFlag(scope, "raised").expired).toBe(true);
  expect(tokens.get(target.id)).toBe(target);
});

it("a separate Raise Zombie action cannot bypass kill verification", async () => {
  const activity = { item: { system: { identifier: "finger-of-death" } } };
  expect(events.get("dnd5e.preSummon")(activity)).toBe(false);
  await expect(CONFIG.queries["darsh-loot.animate"]({ kind: "zombie", spell: "finger-of-death", corpse: target.uuid, caster: caster.uuid },
    { user: game.user })).rejects.toThrow("DLO.Necro.KillRequired");
});

it("GM queues the actual lethal target only once, and undo cancels it before the caster's turn", async () => {
  const { RESOLUTION_HOOK } = await import("../module/scripts/adapter/engine.mjs");
  const victim = new FakeActor({ id: "bandit", name: "Bandit", type: "npc" });
  victim.system.details = { type: { value: "humanoid" } };
  victim.system.attributes.hp.value = 0;
  // As on the native GM client, the status arrives after applied damage.
  setTimeout(() => victim.statuses.add("dead"), 10);
  const body = token("bandit", victim, 100);
  documents.set("activity", { actor, item: { system: { identifier: "finger-of-death" } } });
  const turn = { tokenId: caster.id, token: caster, sceneId: null };
  const fight = { id: "fight", started: true, turn: 0, round: 1, combatants: [turn], combatant: turn, setFlag: vi.fn() };
  game.combats.set(fight.id, fight);
  const hit = { token: body.uuid, actor: victim.uuid };
  const r = { id: "kill", source: actor.uuid, activity: "activity", step: "done",
    log: [{ ...hit, at: "applyDamage", before: { value: 1 }, after: { value: 0 } }],
    targets: [{ ...hit, damage: { applied: 1 } }] };
  const resolve = events.get(RESOLUTION_HOOK);
  await resolve(r);
  await resolve(r);
  await events.get("combatTurnChange")();
  expect(fight.setFlag).toHaveBeenCalledTimes(1);
  expect(fight.setFlag).toHaveBeenCalledWith(scope, "pendingDeaths", [expect.objectContaining({ corpse: body.uuid, caster: caster.uuid })]);
  await resolve({ ...r, step: "undone" });
  expect(fight.setFlag).toHaveBeenLastCalledWith(scope, "pendingDeaths", []);
});
