/**
 * Nécromancie (SPEC §3.4) : relever un cadavre d'humanoïde en Squelette ou en Zombi, au service du lanceur.
 *
 * Chez le MJ :
 *  1. le trésor du mort est tiré s'il ne l'a pas été, puis **ses affaires tombent au sol** : un conteneur (région d'une
 *     case, §3.2) posé à sa place reçoit son équipement et ses pièces ;
 *  2. le token du mort est **remplacé** par le mort-vivant : un acteur du monde créé depuis le SRD 2014 (nom
 *     traduit par Babele), « Squelette (Bandit) », token lié, propriété des joueurs du lanceur, même disposition que lui.
 * Seule exception à « le token d'un mort reste sur la scène » (SPEC §2), voulue.
 *
 * Deux portes : le bouton « Relever » du HUD (MJ), et le sort lui-même — *Animation des morts* ou la « Relever un zombi » de
 * *Doigt de mort* lancés sur un cadavre relevable : le moteur annonce l'invocation visée (hook `summonOnTargets`, son §118),
 * ce module la reprend chez le joueur qui lance (profil Squelette / Zombi choisi dans la fenêtre de dnd5e) et la fait faire
 * par le MJ actif ; dnd5e ne pose alors pas de créature neuve.
 */
import { MODULE_ID, loc, log } from "../shared.mjs";
import { duringReplacement } from "./loot-mark.mjs";
import { includesToken } from "../core/combat-loot.mjs";
import { route, routeClaim } from "./router.mjs";
import { askGM } from "./take.mjs";
import { operation } from "../adapter/ledger.mjs";
import { ensureRolled } from "./treasure.mjs";
import { ensureStore } from "./containers.mjs";
import { corpseToken, tokenDistance, transfer, lootView } from "../adapter/dnd5e.mjs";
import { createPile, pileAt, MIXED_PILE_IMG } from "../adapter/drop.mjs";
import { pileSpot } from "../core/drop.mjs";
import { CONTROL_SECONDS, canRenew, expiredControl, lethalTarget, riseDue, renewalLimit, UNDEAD, UNDEAD_PACK, raisingLimit, SPELL_RANGE_FT, RAISING_SPELLS, canAnimate, undeadKindOf, feetToSceneUnits } from "../core/necromancy.mjs";
import { engineExtraTurn, RESOLUTION_HOOK, SUMMON_ON_TARGETS_HOOK, engineIdentifier } from "../adapter/engine.mjs";

const ANIMATE_QUERY = `${MODULE_ID}.animate`;
const FOLDER_FLAG = "undead";
const RENEW_QUERY = `${MODULE_ID}.renewUndead`;
const activeGM = () => game.users.activeGM?.isSelf === true;
const time = () => game.time.worldTime;
const resolve = uuid => uuid ? fromUuidSync(uuid, { strict: false }) : null;
const raised = actor => actor?.getFlag?.(MODULE_ID, "raised");
const inReach = (caster, token) => caster?.parent === token?.parent && tokenDistance(caster, token) <= feetToSceneUnits(SPELL_RANGE_FT, token.parent.grid.units);

/** Corpses being raised right now, at the GM (lot 0, audit of 2026-11-26, defect 6): a second request on the same one is refused. */
const raising = new Set();

/** Ce cadavre peut-il être relevé (par ce sort, identifiant dnd5e, s'il est donné) ? */
export function raisable(tokenDoc, spell=null) {
  const actor = tokenDoc?.actor;
  if ( !actor || !corpseToken(tokenDoc) ) return false;
  return canAnimate({ type: actor.system.details?.type?.value, size: actor.system.traits?.size }, spell);
}

/**
 * Relever un cadavre.
 * @param {TokenDocument} corpse
 * @param {{ kind: "skeleton"|"zombie", caster?: TokenDocument|null, spell?: string|null }} options
 *   `spell` : le sort qui relève (identifiant dnd5e, RAISING_SPELLS) — ses règles de portée et de taille ; sans : Animation des morts.
 */
export function requestAnimate(corpse, { kind, caster=null, spell=null }) {
  return askGM(ANIMATE_QUERY, handleAnimate, { corpse: corpse.uuid, caster: caster?.uuid ?? null, kind, spell });
}

async function handleAnimate({ corpse: corpseUuid, caster: casterUuid, kind, spell=null }, { user }) {
  const corpse = fromUuidSync(corpseUuid, { strict: false });
  const caster = casterUuid ? fromUuidSync(casterUuid, { strict: false }) : null;
  if ( spell === "finger-of-death" ) throw new Error(loc("Necro.KillRequired"));
  if ( !user.isGM && !spell ) throw new Error(loc("Refus.PasAToi"));
  const rules = spell ? RAISING_SPELLS[spell] : null;
  if ( !corpse || !UNDEAD[kind] || (spell && !rules) ) throw new Error(loc("Refus.Introuvable"));
  if ( !raisable(corpse, spell) || (rules && !rules.kinds.includes(kind)) ) throw new Error(loc("Necro.NotRaisable"));
  if ( !user.isGM ) {
    if ( !caster?.actor?.testUserPermission(user, "OWNER") ) throw new Error(loc("Refus.PasAToi"));
    // Un sort nommé doit être sur la fiche du lanceur : un joueur ne choisit pas la portée de Doigt de mort sans le connaître.
    if ( spell && !caster.actor.items.some(i => engineIdentifier(i) === spell) ) throw new Error(loc("Refus.PasAToi"));
  }
  if ( spell && (!caster?.actor || !inReach(caster, corpse)) ) throw new Error(loc("Refus.Loin"));
  return replaceCorpse(corpse, caster, kind, spell);
}

async function replaceCorpse(corpse, caster, kind, spell) {
  const corpseUuid = corpse.uuid;
  const pack = game.packs.get(UNDEAD_PACK);
  if ( !pack?.index?.has(UNDEAD[kind]) ) throw new Error(loc("Necro.NeedMM"));

  // Two requests on the same corpse (two casters, a double click): the second used to create a second undead without a token.
  if ( raising.has(corpseUuid) ) throw new Error(loc("Necro.Busy"));
  raising.add(corpseUuid);
  try { return await duringReplacement(corpse, () => raise({ corpse, caster, kind, pack, spell })); }
  finally { raising.delete(corpseUuid); }
}

/**
 * The raising itself, as one operation (lot 0, defect 3): the undead and its token exist **before** the corpse leaves, so a
 * write that fails takes them back and the corpse is still there — before, the corpse was deleted first and a failure left
 * neither corpse nor undead. Belongings already dropped stay in their pile at the feet of the corpse (the trace says so).
 */
async function raise({ corpse, caster, kind, pack, spell }) {
  const place = { x: corpse._source.x, y: corpse._source.y, elevation: corpse._source.elevation, level: corpse._source.level };
  const disposition = caster?.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY;
  const scene = corpse.parent;
  const corpseName = corpse.name;
  const { undead, token, remains } = await operation({ label: loc("Op.Raise", { corpse: corpseName }),
    plan: [loc("Op.RaisePlan", { corpse: corpseName, scene: scene.name ?? "" })] }, async op => {
    const undead = await createUndead(pack, kind, corpse, caster, spell);
    op.did(loc("Op.Step.Created", { what: undead.name }), () => undead.delete());
    const tokenData = (await undead.getTokenDocument({ ...place, actorLink: true, disposition })).toObject();
    const [token] = await scene.createEmbeddedDocuments("Token", [tokenData]);
    op.did(loc("Op.Step.Placed", { what: undead.name }), () => token.delete());
    const remains = await dropBelongings(corpse);
    if ( remains ) op.did(loc("Op.Step.Belongings", { who: corpseName }), async () => { throw new Error(loc("Op.BelongingsStay")); });
    await corpse.delete();
    return { undead, token, remains };
  });

  ChatMessage.implementation.create({
    content: `<p>${loc("Necro.Chat", { caster: caster?.name ?? loc("Necro.Someone"), corpse: corpseName, undead: undead.name })}</p>`,
    speaker: caster ? ChatMessage.implementation.getSpeaker({ token: caster }) : undefined,
    flags: { [MODULE_ID]: { animate: true } }
  });
  log.info(`${corpseName} raised:`, undead.name, remains ? `(belongings: ${remains.name})` : "");
  return { undead: undead.uuid, token: token.uuid, remains: remains?.uuid ?? null };
}

/**
 * Les affaires du mort au sol : un tas (§3.8) dans le quart haut-gauche de sa case — celui qui y est déjà, sinon un nouveau, visible
 * tout de suite (pas d'effet de lancer) — rempli de son équipement et de ses pièces.
 */
async function dropBelongings(corpse) {
  await ensureRolled(corpse);
  const view = lootView(corpse.actor);
  if ( view.empty ) return null;
  const scene = corpse.parent;
  const s = corpse._source;
  const size = scene.grid.size;
  const center = pileSpot(scene.grid.getTopLeftPoint({ x: s.x + (size / 2), y: s.y + (size / 2) }), size);
  let region = pileAt(scene, center, s.level);
  if ( !region ) {
    const created = await createPile(scene, center, { level: s.level, elevation: s.elevation ?? 0,
      img: MIXED_PILE_IMG, name: loc("Necro.Remains", { name: corpse.name }), lastDrop: null });
    await created.tile.update({ alpha: 1 });
    region = created.region;
  }
  const store = await ensureStore(region.behaviors.contents[0]);
  await transfer(corpse.actor, store, { itemIds: view.entries.map(e => e.id), coins: true });
  return region;
}

/** Le dossier « Morts-vivants animés », créé au besoin. */
async function undeadFolder() {
  const found = game.folders.find(f => (f.type === "Actor") && f.getFlag(MODULE_ID, FOLDER_FLAG));
  return found ?? Folder.implementation.create({ name: loc("Necro.Folder"), type: "Actor", color: "#3f4a3a",
    flags: { [MODULE_ID]: { [FOLDER_FLAG]: true } } });
}

/** L'acteur du mort-vivant : copie du SRD 2014, au nom du mort, propriété des joueurs du lanceur. */
async function createUndead(pack, kind, corpse, caster, spell) {
  const folder = await undeadFolder();
  const owners = caster?.actor
    ? game.users.filter(u => !u.isGM && caster.actor.testUserPermission(u, "OWNER")).map(u => u.id) : [];
  const ownership = { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE,
    ...Object.fromEntries(owners.map(id => [id, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER])) };
  const source = await pack.getDocument(UNDEAD[kind]);
  // Pas `importFromCompendium` : il efface la propriété (`clearOwnership`), garde le dossier du compendium et bascule
  // la barre latérale (client/documents/abstract/world-collection.mjs:80).
  const data = game.actors.fromCompendium(source);
  const name = loc("Necro.Name", { undead: source.name, name: corpse.name });
  data.name = name;
  data.folder = folder.id;
  data.ownership = ownership;
  foundry.utils.setProperty(data, "prototypeToken.name", name);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.raised`, {
    kind, from: corpse.name, by: caster?.actor?.uuid ?? null, spell,
    ...(spell === "animate-dead" ? { until: time() + CONTROL_SECONDS, grants: owners } : {})
  });
  const undead = await Actor.implementation.create(data);
  if ( spell === "animate-dead" ) temporary.add(undead.id);
  return undead;
}

/* ---- HUD du token (MJ) ---- */

async function chooseAndAnimate(corpse) {
  const caster = canvas.tokens.controlled.map(t => t.document).find(t => t !== corpse) ?? null;
  const kind = await foundry.applications.api.DialogV2.wait({
    classes: ["dlo-loot", "das-themed"],
    window: { title: loc("Necro.DialogTitle", { name: corpse.name }), icon: "fa-solid fa-skull" },
    content: `<p>${caster ? loc("Necro.DialogCaster", { name: foundry.utils.escapeHTML(caster.name) }) : loc("Necro.DialogNoCaster")}</p>`,
    buttons: [
      { action: "skeleton", label: loc("Necro.Skeleton"), icon: "fa-solid fa-skull" },
      { action: "zombie", label: loc("Necro.Zombie"), icon: "fa-solid fa-person-rays" }
    ],
    rejectClose: false
  });
  if ( kind ) await requestAnimate(corpse, { kind, caster });
}

function onRenderTokenHUD(hud, html) {
  const tokenDoc = hud.document;
  if ( !game.user.isGM || !raisable(tokenDoc) ) return;
  const column = html.querySelector(".col.left");
  if ( !column || column.querySelector(".dlo-necro") ) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "control-icon dlo-necro";
  button.dataset.tooltip = loc("Necro.Hud");
  button.innerHTML = `<i class="fa-solid fa-skull"></i>`;
  button.addEventListener("click", () => chooseAndAnimate(tokenDoc));
  column.append(button);
}

export function registerNecromancyInit() {
  CONFIG.queries[ANIMATE_QUERY] = handleAnimate;
  CONFIG.queries[RENEW_QUERY] = handleRenew;
}

/* ---- le sort (moteur, §118) ---- */

/**
 * Le moteur demande qui reprend une invocation lancée sur des cibles, chez le joueur qui lance : un sort qui relève, visant au
 * moins un cadavre relevable — on relève ces cadavres-là (les autres cibles ne donnent rien) ; dnd5e ne pose rien. Un profil
 * qui ne dit pas quel mort-vivant : on rend la main (faux), dnd5e pose son invocation.
 */
function onSummonOnTargets(takers, { activity, caster, targets }) {
  // L'identifiant que le moteur reconnaît, pas `system.identifier` nu : un sort traduit, importé ou lu sur un parchemin compte aussi.
  const spell = engineIdentifier(activity?.item);
  if ( !RAISING_SPELLS[spell] ) return;
  if ( spell === "finger-of-death" ) {
    // Its optional summon activity must never turn an unrelated corpse into a permanent servant.
    takers.push(async () => { ui.notifications.warn(loc("Necro.KillRequired")); return true; });
    return;
  }
  const corpses = (targets ?? []).filter(t => raisable(t, spell));
  const servants = (targets ?? []).filter(t => raised(t.actor)?.spell === "animate-dead");
  if ( servants.length ) {
    takers.push(async () => {
      if ( corpses.length ) ui.notifications.warn(loc("Necro.Mixed"));
      else await askGM(RENEW_QUERY, handleRenew, {
        caster: caster?.uuid, targets: servants.map(t => t.uuid), level: activity.item.system?.level
      });
      return true;
    });
    return;
  }
  if ( !corpses.length ) return;
  takers.push(async ({ profile }) => {
    const kind = undeadKindOf(spell, profile);
    if ( !kind ) { log.warn(`${activity.item.name}: no undead for profile`, profile?.name); return false; }
    // Un refus du MJ (portée, pas de MJ) est déjà signalé par askGM ; le sort est pris en charge ici quoi qu'il arrive : pas de
    // créature neuve posée par dnd5e à la place du cadavre.
    const limit = raisingLimit(spell, activity.item.system?.level);
    for ( const corpse of corpses.slice(0, limit) ) await requestAnimate(corpse, { kind, caster, spell });
    return true;
  });
}

// The legacy SRD also provides a separate Cast: Reassert Control utility activity.
function onReassert(activity, config, results) {
  if ( activity?.type !== "utility" || engineIdentifier(activity.item) !== "animate-dead" ) return;
  const caster = activity.getUsageToken?.();
  const targets = Array.from(game.user.targets ?? [], t => t.document ?? t);
  if ( !caster || !targets.length || targets.some(t => raised(t.actor)?.spell !== "animate-dead") ) {
    ui.notifications.warn(loc("Necro.Mixed"));
    return;
  }
  const scaling = config?.scaling ?? results?.message?.system?.scaling;
  const level = Number.isFinite(scaling) ? 3 + scaling : activity.item.system?.level;
  return askGM(RENEW_QUERY, handleRenew, { caster: caster.uuid, targets: targets.map(t => t.uuid), level });
}

const temporary = new Set();
const pending = new Map();
const queued = new Set();
const expiring = new Set();

async function handleRenew({ caster: uuid, targets, level }, { user }) {
  const caster = resolve(uuid);
  if ( !caster?.actor?.testUserPermission(user, "OWNER") || !Array.isArray(targets)
    || (!user.isGM && !caster.actor.items.some(i => engineIdentifier(i) === "animate-dead")) ) throw new Error(loc("Refus.PasAToi"));
  const batch = new Map();
  const now = time();
  for ( const id of targets ) {
    const token = resolve(id);
    const actor = token?.actor;
    if ( !actor || actor.statuses.has("dead") || !canRenew(raised(actor), caster.actor.uuid, now) ) throw new Error(loc("Necro.NotRaisable"));
    if ( !inReach(caster, token) ) throw new Error(loc("Refus.Loin"));
    batch.set(actor.id, actor);
    if ( batch.size === renewalLimit(level) ) break;
  }
  for ( const actor of batch.values() ) {
    await actor.setFlag(MODULE_ID, "raised.until", now + CONTROL_SECONDS);
    temporary.add(actor.id);
    log.info(loc("Necro.Renewed", { name: actor.name }));
  }
  return batch.size;
}

async function expireControl() {
  if ( !activeGM() ) return;
  for ( const id of temporary ) {
    const actor = game.actors.get(id);
    const mark = raised(actor);
    if ( !actor || !mark || mark.expired ) { temporary.delete(id); continue; }
    if ( expiring.has(id) ) continue;
    const levels = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const revoke = expiredControl(mark, time(), actor.ownership, levels.OWNER);
    if ( !revoke ) continue;
    expiring.add(id);
    try {
      const changes = { [`flags.${MODULE_ID}.raised.expired`]: true };
      for ( const userId of revoke ) if ( !game.users.get(userId)?.isGM ) changes[`ownership.${userId}`] = levels.NONE;
      await actor.update(changes);
      temporary.delete(id);
      ui.notifications.info(loc("Necro.Expired", { name: actor.name }));
    } finally { expiring.delete(id); }
  }
}

// In dnd5e 6.1 the GM can receive applied damage before the separate Dead
// effect is created. A drop to zero alone never proves death.
const confirming = new Set();
async function confirmDeath(job) {
  confirming.add(job.id);
  try {
    for ( let attempt = 0; attempt <= 50 && confirming.has(job.id) && activeGM(); attempt++ ) {
      const token = resolve(job.corpse);
      if ( token?.actor?.uuid !== job.victim || token.actor.system.attributes?.hp?.value !== 0 ) return false;
      if ( raisable(token, "finger-of-death") ) return true;
      await new Promise(done => setTimeout(done, 100));
    }
    return false;
  } finally { confirming.delete(job.id); }
}

// Core publishes the completed resolution on the active GM. Never trust a client-supplied kill or a bare summon.
async function onDeathSpell(resolution) {
  if ( !activeGM() ) return;
  if ( resolution.step === "undone" ) {
    confirming.delete(resolution.id);
    const job = pending.get(resolution.id);
    if ( job ) await discard(job);
    return;
  }
  const hit = lethalTarget(resolution);
  if ( !hit || queued.has(resolution.id) || confirming.has(resolution.id) ) return;
  const activity = resolve(resolution.activity);
  if ( engineIdentifier(activity?.item) !== "finger-of-death" || activity.actor?.uuid !== resolution.source ) return;
  const corpse = resolve(hit.token);
  if ( corpse?.actor?.uuid !== hit.actor || corpse.actor.type !== "npc" ) return;
  const scene = corpse.parent;
  const speaker = game.messages.get(resolution.origin ?? resolution.carrier)?.speaker;
  const caster = scene.tokens.get(speaker?.token) ?? scene.tokens.find(t => t.actor?.uuid === resolution.source);
  if ( caster?.actor?.uuid !== resolution.source ) return;
  const combat = game.combats?.find(c => c.started && includesToken(c, caster));
  const job = { id: resolution.id, corpse: corpse.uuid, victim: hit.actor, source: resolution.source, caster: caster.uuid,
    casterId: caster.id, combat: combat?.id ?? null, round: combat?.round, turn: combat?.turn, extra: engineExtraTurn(combat), time: time() };
  if ( !await confirmDeath(job) ) return;
  queued.add(job.id);
  pending.set(job.id, job);
  // Combat flags are GM-managed. They survive a client reload or a change of active GM.
  if ( combat ) await combat.setFlag(MODULE_ID, "pendingDeaths", jobsOf(combat));
  await checkDeaths();
}

const jobsOf = combat => Array.from(pending.values()).filter(j => j.combat === combat.id);

async function discard(job) {
  pending.delete(job.id);
  const combat = job.combat && game.combats.get(job.combat);
  if ( combat ) await combat.setFlag(MODULE_ID, "pendingDeaths", jobsOf(combat));
}

async function checkDeaths() {
  if ( !activeGM() ) return;
  for ( const job of pending.values() ) {
    const combat = job.combat && game.combats.get(job.combat);
    const corpse = resolve(job.corpse);
    const caster = resolve(job.caster);
    if ( corpse?.actor?.uuid !== job.victim || caster?.actor?.uuid !== job.source || corpse.parent !== caster.parent
      || !raisable(corpse, "finger-of-death") || corpse.actor.system.attributes?.hp?.value !== 0 ) {
      await discard(job);
      continue;
    }
    if ( !riseDue(job, combat, time(), engineExtraTurn(combat)) ) continue;
    await discard(job);
    await replaceCorpse(corpse, caster, "zombie", "finger-of-death");
  }
}

async function restoreControl() {
  if ( !activeGM() ) return;
  for ( const actor of game.actors.contents ?? game.actors ) if ( raised(actor)?.until ) temporary.add(actor.id);
  for ( const combat of game.combats.contents ?? game.combats ) {
    for ( const job of combat.getFlag(MODULE_ID, "pendingDeaths") ?? [] ) {
      queued.add(job.id);
      pending.set(job.id, job);
    }
  }
  await Promise.all([expireControl(), checkDeaths()]);
}

export function registerNecromancy() {
  route("dnd5e.postUseActivity", "Animate Dead reassert control", onReassert);
  routeClaim("dnd5e.preSummon", "Finger of Death requires a verified kill", activity => {
    if ( engineIdentifier(activity?.item) !== "finger-of-death" ) return;
    ui.notifications.warn(loc("Necro.KillRequired"));
    return false;
  });
  route(RESOLUTION_HOOK, "Finger of Death lethal damage", onDeathSpell);
  route("updateCombat", "Finger of Death additional turns", (combat, change) => {
    if ( change.flags && jobsOf(combat).length ) return checkDeaths();
  });
  route("combatTurnChange", "Finger of Death next turn", checkDeaths);
  route("deleteCombat", "Finger of Death after combat", checkDeaths);
  route("updateWorldTime", "undead control duration", () => Promise.all([expireControl(), checkDeaths()]));
  route("userConnected", "restore undead control", user => user.isGM ? restoreControl() : null);
  restoreControl().catch(err => log.error("undead control", err));
  route("renderTokenHUD", "Raise button", onRenderTokenHUD);
  route(SUMMON_ON_TARGETS_HOOK, "raise the targeted corpse", onSummonOnTargets);
}
