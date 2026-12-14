import { includesToken } from "../module/scripts/core/combat-loot.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { legacyWorld, engineIdentifier } from "../module/scripts/adapter/engine.mjs";

function world() {
  const core = { title: "DAS Legacy Core", active: true, api: { active: true,
    objectInteractions: Object.fromEntries(["cost", "pay", "withLock", "preview", "spend", "reset"].map(name => [name, vi.fn()])) } };
  vi.stubGlobal("game", { system: { id: "dnd5e" }, settings: { get: () => "legacy" },
    modules: new Map([["dnd5e-combat", core]]) });
  return core;
}

afterEach(() => vi.unstubAllGlobals());
describe("Legacy integration", () => {
  it("accepts Legacy before Core finishes initialization and checks its API at ready", () => {
    const core = world();
    expect(legacyWorld(true)).toBe(true);
    delete core.api.objectInteractions.withLock;
    expect(legacyWorld(true)).toBe(false);
    core.api.active = false;
    expect(legacyWorld()).toBe(true);
    expect(legacyWorld(true)).toBe(false);
    core.active = false;
    expect(legacyWorld()).toBe(false);
  });
  it("rejects the upstream edition even though the ID matches", () => {
    world().title = "DAS Core";
    expect(legacyWorld()).toBe(false);
  });
  it("does not automate modern worlds or Midi-QOL worlds", () => {
    world();
    globalThis.game.settings.get = () => "modern";
    expect(legacyWorld()).toBe(false);
    world();
    globalThis.game.modules.set("midi-qol", { active: true });
    expect(legacyWorld()).toBe(false);
  });
  it("respects content exclusions and revised items even with a matching alias", () => {
    const core = world();
    core.api.content = { identifierOf: () => ({ id: "fast-hands" }) };
    expect(engineIdentifier({ system: { source: { rules: "2024" } } })).toBe("");
    core.api.content.of = () => ({ withoutDas: true });
    expect(engineIdentifier({ system: { identifier: "fast-hands" } })).toBe("");
  });
});

it("resolves v14 combatants without stored scene IDs without matching a different scene", () => {
  const token = { id: "t", parent: { id: "arena" } };
  const cb = { tokenId: token.id, sceneId: null, token };
  const combat = { combatants: [cb], scene: token.parent };
  expect(includesToken(combat, token)).toBe(true);
  cb.token = null;
  expect(includesToken(combat, token)).toBe(true);
  expect(includesToken(combat, { id: "t", parent: { id: "elsewhere" } })).toBe(false);
  cb.sceneId = "elsewhere";
  expect(includesToken(combat, token)).toBe(false);
});
