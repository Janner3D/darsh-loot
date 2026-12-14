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
import { route } from "./router.mjs";
import { askGM } from "./take.mjs";
import { operation } from "../adapter/ledger.mjs";
import { ensureRolled } from "./treasure.mjs";
import { ensureStore } from "./containers.mjs";
import { corpseToken, tokenDistance, transfer, lootView } from "../adapter/dnd5e.mjs";
import { createPile, pileAt, MIXED_PILE_IMG } from "../adapter/drop.mjs";
import { pileSpot } from "../core/drop.mjs";
import { UNDEAD, UNDEAD_PACK, raisingLimit, SPELL_RANGE_FT, RAISING_SPELLS, canAnimate, undeadKindOf, feetToSceneUnits } from "../core/necromancy.mjs";
import { SUMMON_ON_TARGETS_HOOK, engineIdentifier } from "../adapter/engine.mjs";

const ANIMATE_QUERY = `${MODULE_ID}.animate`;
const FOLDER_FLAG = "undead";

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
  const rules = spell ? RAISING_SPELLS[spell] : null;
  if ( !corpse || !UNDEAD[kind] || (spell && !rules) ) throw new Error(loc("Refus.Introuvable"));
  if ( !raisable(corpse, spell) || (rules && !rules.kinds.includes(kind)) ) throw new Error(loc("Necro.NotRaisable"));
  if ( !user.isGM ) {
    if ( !caster?.actor?.testUserPermission(user, "OWNER") ) throw new Error(loc("Refus.PasAToi"));
    // Un sort nommé doit être sur la fiche du lanceur : un joueur ne choisit pas la portée de Doigt de mort sans le connaître.
    if ( spell && !caster.actor.items.some(i => engineIdentifier(i) === spell) ) throw new Error(loc("Refus.PasAToi"));
    const rangeFt = rules ? rules.rangeFt : SPELL_RANGE_FT;
    if ( caster.parent !== corpse.parent ) throw new Error(loc("Refus.Loin"));
    if ( (rangeFt !== null) && (tokenDistance(caster, corpse) > feetToSceneUnits(rangeFt, corpse.parent.grid.units)) ) throw new Error(loc("Refus.Loin"));
  }
  const pack = game.packs.get(UNDEAD_PACK);
  if ( !pack?.index?.has(UNDEAD[kind]) ) throw new Error(loc("Necro.NeedMM"));

  // Two requests on the same corpse (two casters, a double click): the second used to create a second undead without a token.
  if ( raising.has(corpseUuid) ) throw new Error(loc("Necro.Busy"));
  raising.add(corpseUuid);
  try { return await duringReplacement(corpse, () => raise({ corpse, caster, kind, pack })); }
  finally { raising.delete(corpseUuid); }
}

/**
 * The raising itself, as one operation (lot 0, defect 3): the undead and its token exist **before** the corpse leaves, so a
 * write that fails takes them back and the corpse is still there — before, the corpse was deleted first and a failure left
 * neither corpse nor undead. Belongings already dropped stay in their pile at the feet of the corpse (the trace says so).
 */
async function raise({ corpse, caster, kind, pack }) {
  const place = { x: corpse._source.x, y: corpse._source.y, elevation: corpse._source.elevation, level: corpse._source.level };
  const disposition = caster?.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY;
  const scene = corpse.parent;
  const corpseName = corpse.name;
  const { undead, token, remains } = await operation({ label: loc("Op.Raise", { corpse: corpseName }),
    plan: [loc("Op.RaisePlan", { corpse: corpseName, scene: scene.name ?? "" })] }, async op => {
    const undead = await createUndead(pack, kind, corpse, caster);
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
async function createUndead(pack, kind, corpse, caster) {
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
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.raised`, { kind, from: corpse.name, by: caster?.actor?.uuid ?? null });
  return Actor.implementation.create(data);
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
  const corpses = (targets ?? []).filter(t => raisable(t, spell));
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

export function registerNecromancy() {
  route("renderTokenHUD", "Raise button", onRenderTokenHUD);
  route(SUMMON_ON_TARGETS_HOOK, "raise the targeted corpse", onSummonOnTargets);
}
