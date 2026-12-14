/**
 * 0.25.0 (2026-12-06, user's decision after Ceddy's report « cannot pick up items during combat ») — looting during a combat, world
 * setting `combatLoot` (default « taking costs the Use an Object action »). Played on the bench: GM client, and the real player client.
 * On a temporary ACTIVE scene, « claude player »'s character, a dead goblin (a scimitar, a dagger, 5 gp) and a live goblin, in a
 * started combat on the character's turn:
 *  1. the player's right-click menu on the corpse offers « Search the body » (it was hidden in combat before 0.25.0);
 *  2. the player takes the scimitar: it arrives, and the character's action is spent (the Core's budget says « noAction »);
 *  3. the dagger from the same corpse, the same turn: free (paid once per source and per turn);
 *  4. a ground pile next to the character: picking up from it is free (an object interaction), even with no action left;
 *  5. setting « No, after the combat »: the menu entry is gone, and a take is refused with a forceable refusal;
 *  6. no action left, another corpse: refused (forceable); forced, the item arrives and the GM gets a whispered note.
 * Restored: the active and viewed scenes, the settings, the combat, the character's items and purse, the test actors.
 *
 * Run with the Core's runner (on the bench: `npm run banc:passe -- --module darsh-loot "<worktree>" "<this path>"`).
 */
export default {
  name: "loot — 0.25.0: looting during combat (Use an Object action once per source and turn, piles free, setting off)",
  players: true,

  async run(ctx) {
    const gm = async (code, args) => (await ctx.call("run-script", { code, ...(args ? { args } : {}), waitMs: 30000 }))?.result;

    const setup = await gm(`
      const S = (k, v) => game.settings.set("darsh-loot", k, v);
      const player = game.users.find(u => u.name === "claude player");
      const actor = game.actors.find(a => (a.type === "character") && player && a.testUserPermission(player, "OWNER"));
      if ( !player || !actor ) return { missing: true };
      const TEST = { "darsh-loot": { test: true } };
      const KEYS = ["combatLoot", "corpseLoot", "reach", "autoTreasure", "whoLoots", "pockets", "announce"];
      const previous = { scene: canvas.scene?.id ?? null, level: canvas.level?.id ?? null, active: game.scenes.active?.id ?? null,
        settings: Object.fromEntries(KEYS.map(k => [k, game.settings.get("darsh-loot", k)])),
        purse: { ...actor.system.currency }, items: actor.items.map(i => i.id) };
      const goblin = (name, items) => Actor.implementation.create({ name, type: "npc", img: "icons/svg/skull.svg", flags: TEST,
        system: { attributes: { hp: { value: 7, max: 7 } }, currency: { gp: 5 }, details: { cr: 0.25, type: { value: "humanoid" } } },
        items: items.map(n => ({ name: n, type: "weapon", system: { quantity: 1, properties: ["gear"] } })) });
      const g1 = await goblin("DAS combat-loot goblin A", ["DAS test scimitar", "DAS test dagger"]);
      const g2 = await goblin("DAS combat-loot goblin B", ["DAS test club"]);
      const g3 = await goblin("DAS combat-loot goblin C", []);
      const scene = await Scene.create({ name: "DAS Loot — looting during combat (test)", width: 1500, height: 1000, padding: 0,
        grid: { size: 100, distance: 5 }, tokenVision: false, environment: { darknessLevel: 0, globalLight: { enabled: true } },
        ownership: { default: 2 }, flags: TEST });
      const H = CONST.TOKEN_DISPOSITIONS.HOSTILE, F = CONST.TOKEN_DISPOSITIONS.FRIENDLY;
      const at = (a, x, y, extra={}) => ({ name: a.name, actorId: a.id, x, y, elevation: 0, ...extra });
      const tokens = await scene.createEmbeddedDocuments("Token", [at(actor, 400, 300, { actorLink: true, disposition: F }),
        at(g1, 500, 300, { disposition: H }), at(g2, 400, 400, { disposition: H }), at(g3, 900, 300, { disposition: H })]);
      await S("combatLoot", "action"); await S("corpseLoot", true); await S("reach", 10); await S("autoTreasure", false);
      await S("whoLoots", "all"); await S("pockets", false); await S("announce", "all");
      await scene.activate();
      await scene.view();
      for ( let i = 0; i < 40 && ((canvas.scene?.id !== scene.id) || !canvas.ready); i++ ) await new Promise(r => setTimeout(r, 250));
      await new Promise(r => setTimeout(r, 1000));
      const of = a => tokens.find(t => t.actorId === a.id);
      const map = { actor: of(actor), g1: of(g1), g2: of(g2), g3: of(g3) };
      // Goblins A and B die; goblin C lives (the combat goes on).
      for ( const k of ["g1", "g2"] ) {
        await map[k].actor.update({ "system.attributes.hp.value": 0 });
        await new Promise(r => setTimeout(r, 300));
        // The Core may already have marked it dead at 0 HP.
        if ( !map[k].actor.statuses.has("dead") ) await map[k].actor.toggleStatusEffect("dead", { active: true, overlay: true });
      }
      const combat = await Combat.implementation.create({ scene: scene.id });
      await combat.createEmbeddedDocuments("Combatant", ["actor", "g1", "g2", "g3"].map(k => ({ tokenId: map[k].id, sceneId: scene.id })));
      // The Core's turn budget reads the active combat (game.combat): the bench world may hold another one.
      await combat.activate();
      await combat.startCombat();
      const turn = combat.turns.findIndex(c => c.tokenId === map.actor.id);
      await combat.update({ turn });
      await new Promise(r => setTimeout(r, 500));
      // A ground pile next to the character (a test torch dropped there by the GM).
      const [torch] = await actor.createEmbeddedDocuments("Item", [{ name: "DAS test torch", type: "loot", system: { quantity: 1 } }]);
      await game.modules.get("darsh-loot").api.drop(torch, { x: 350, y: 250 });
      await new Promise(r => setTimeout(r, 1500));
      const pile = scene.regions.find(r => r.getFlag("darsh-loot", "pile"));
      const pileBehavior = pile?.behaviors.find(b => b.type === "darsh-loot.container") ?? null;
      return { previous, scene: scene.id, combat: combat.id, viewed: canvas.scene?.id === scene.id, actor: actor.id,
        started: combat.started, active: game.combat?.id === combat.id, myTurn: combat.combatant?.tokenId === map.actor.id, pile: pileBehavior?.uuid ?? null,
        tokens: Object.fromEntries(Object.entries(map).map(([k, t]) => [k, t.id])),
        uuids: Object.fromEntries(Object.entries(map).map(([k, t]) => [k, t.uuid])) };`);
    if ( setup?.missing ) { ctx.log("no character owned by « claude player »: not applicable"); return; }
    if ( !ctx.expect(setup?.viewed && setup.started && setup.active && setup.myTurn, `test scene, a started combat on the character's turn (${JSON.stringify({ viewed: setup?.viewed, started: setup?.started, myTurn: setup?.myTurn })})`) ) return;
    ctx.restore(() => gm(`
      const p = args.previous;
      for ( const c of game.combats.filter(c => c.scene?.id === args.scene) ) await c.delete();
      for ( const app of foundry.applications.instances.values() ) if ( app.id?.startsWith("darsh-loot-") ) await app.close().catch(() => {});
      if ( p.active ) await game.scenes.get(p.active)?.activate();
      if ( p.scene ) await game.scenes.get(p.scene)?.view(p.level ? { level: p.level } : {});
      const sceneUuid = game.scenes.get(args.scene)?.uuid ?? "Scene." + args.scene;
      await game.scenes.get(args.scene)?.delete();
      for ( const [k, v] of Object.entries(p.settings) ) await game.settings.set("darsh-loot", k, v);
      const actor = game.actors.get(args.actor);
      if ( actor ) {
        await actor.update({ "system.currency": p.purse });
        const extra = actor.items.filter(i => !p.items.includes(i.id)).map(i => i.id);
        if ( extra.length ) await actor.deleteEmbeddedDocuments("Item", extra);
      }
      const left = game.actors.filter(a => a.getFlag("darsh-loot", "test") || String(a.getFlag("darsh-loot", "containerOf") ?? "").startsWith(sceneUuid));
      if ( left.length ) await Actor.implementation.deleteDocuments(left.map(a => a.id));
      return true;`, setup).catch(err => ctx.log(`cleanup: ${err.message}`)));

    const who = await ctx.asPlayer(`return { user: game.user.name, gm: game.user.isGM, activeGM: game.users.activeGM?.name ?? null };`);
    if ( !ctx.expect(who && !who.gm && who.activeGM, `a player client (${who?.user}) with an active GM (${who?.activeGM})`) ) return;

    /** The player's request to the GM, as the search window sends it; `{ ok }` or `{ error }` (the refusal's text). */
    const take = async (source, names, extra={}) => {
      // The item ids, read at the GM (who sees every store), then the request from the player's client.
      const ids = await gm(`
        const src = fromUuidSync(args.source.uuid);
        const holder = (args.source.kind === "corpse") ? src.actor : fromUuidSync(src.system?.actor ?? "", { strict: false });
        return (holder?.items ?? []).filter(i => args.names.includes(i.name)).map(i => i.id);`, { source, names });
      return ctx.asPlayer(`
        try {
          await game.users.activeGM.query("darsh-loot.take", { source: args.source, looter: args.looter, itemIds: args.ids, coins: false,
            ...args.extra }, { timeout: 20000 });
          return { ok: true, ids: args.ids.length };
        } catch(err) { return { error: String(err?.message ?? err), ids: args.ids.length }; }`,
        { source, ids: ids ?? [], extra, looter: setup.uuids.actor });
    };
    const has = name => gm(`return game.actors.get(args.actor).items.filter(i => i.name === args.name).length;`, { ...setup, name });
    const issues = () => gm(`return game.modules.get("dnd5e-combat").api.budget.issues(game.actors.get(args.actor), "action");`, setup);
    const menu = target => ctx.asPlayer(`
      const token = fromUuidSync(args.uuids.actor), entries = [];
      Hooks.callAll("dnd5e-combat.tokenMenu", entries, { token, target: fromUuidSync(args.target) });
      return entries.map(e => e.label);`, { ...setup, target });
    const corpse = k => ({ kind: "corpse", uuid: setup.uuids[k] });
    const searchLabel = await ctx.asPlayer(`return game.i18n.localize("DLO.Window.SearchCorpse");`);

    // 1. The menu offers « Search the body » in combat.
    const labels = await menu(setup.uuids.g1);
    ctx.expect(labels?.includes(searchLabel), `the player's menu on the corpse offers « ${searchLabel} » in combat (${JSON.stringify(labels)})`);

    // 2. The scimitar: arrives, the action is spent.
    ctx.expect((await issues())?.length === 0, "before: the character still has its action");
    const r2 = await take(corpse("g1"), ["DAS test scimitar"]);
    ctx.expect(r2?.ok && (await has("DAS test scimitar")) === 1, `the scimitar is taken in combat (${JSON.stringify(r2)})`);
    const after2 = await issues();
    ctx.expect(after2?.includes("noAction"), `taking from the corpse spent the Use an Object action (${JSON.stringify(after2)})`);

    // 3. The dagger, same corpse, same turn: free.
    const r3 = await take(corpse("g1"), ["DAS test dagger"]);
    ctx.expect(r3?.ok && (await has("DAS test dagger")) === 1, `same corpse, same turn: the dagger comes free (${JSON.stringify(r3)})`);

    // 4. A ground pile: free even with no action left.
    if ( ctx.expect(!!setup.pile, "a ground pile lies next to the character") ) {
      const r4 = await take({ kind: "container", uuid: setup.pile }, ["DAS test torch"]);
      ctx.expect(r4?.ok, `picking up from a ground pile is free, even with no action left (${JSON.stringify(r4)})`);
    }

    // 5. Setting off: no menu entry, a forceable refusal.
    await gm(`await game.settings.set("darsh-loot", "combatLoot", "off"); return true;`);
    const labelsOff = await menu(setup.uuids.g2);
    ctx.expect(!labelsOff?.includes(searchLabel), `setting « No »: no « ${searchLabel} » in combat (${JSON.stringify(labelsOff)})`);
    const r5 = await take(corpse("g2"), ["DAS test club"]);
    ctx.expect(r5?.error && (await has("DAS test club")) === 0, `setting « No »: the take is refused (${JSON.stringify(r5)})`);
    await gm(`await game.settings.set("darsh-loot", "combatLoot", "action"); return true;`);

    // 6. No action left, another corpse: refused, then forced.
    const r6 = await take(corpse("g2"), ["DAS test club"]);
    ctx.expect(r6?.error && (await has("DAS test club")) === 0, `no action left: taking from another corpse is refused (${JSON.stringify(r6)})`);
    const before = await gm(`return game.messages.filter(m => m.getFlag("darsh-loot", "forced")).length;`);
    const r6f = await take(corpse("g2"), ["DAS test club"], { force: true });
    await new Promise(r => setTimeout(r, 800));
    const told = await gm(`return game.messages.filter(m => m.getFlag("darsh-loot", "forced")).length;`);
    ctx.expect(r6f?.ok && (await has("DAS test club")) === 1, `forced, the club arrives (${JSON.stringify(r6f)})`);
    ctx.expect(told > before, `the GM is told the rule was overridden (${before} → ${told} whispered notes)`);
  }
};
