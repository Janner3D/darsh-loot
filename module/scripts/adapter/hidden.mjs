/**
 * Ce qui est caché sur une scène (SPEC §3.12, option « cachée ») : les zones DAS cachées (champ `system.hidden`) et les
 * murs cachés (porte secrète, mur éthéré : `flags.darsh-loot.hidden`). Lecture seulement : les écritures sont dans
 * runtime/hidden.mjs, chez le MJ.
 */
import { MODULE_ID } from "../shared.mjs";
import { normalizeHidden, concealed, wallKind, pointSegmentDistance, closestOnSegment, stepToward, HIDDEN_DEFAULTS }
  from "../core/hidden.mjs";
import { regionDistance } from "./dnd5e.mjs";

const fields = foundry.data.fields;

/** Le groupe de champs `hidden` d'une zone DAS (une instance par type : le cœur localise chaque champ une fois). */
export function hiddenField() {
  const d = HIDDEN_DEFAULTS;
  return new fields.SchemaField({
    enabled: new fields.BooleanField({ initial: d.enabled }),
    skill: new fields.StringField({ required: true, blank: false, initial: d.skill,
      choices: { prc: "DND5E.SkillPrc", inv: "DND5E.SkillInv" } }),
    dc: new fields.NumberField({ required: true, integer: true, min: 1, max: 40, initial: d.dc }),
    passive: new fields.NumberField({ required: true, min: 0, max: 120, initial: d.passive }),
    radius: new fields.NumberField({ required: true, min: 0, max: 120, initial: d.radius }),
    found: new fields.BooleanField({ initial: d.found }),
    text: new fields.StringField({ required: true, blank: true, initial: d.text })
  });
}

/** Les types de zones DAS (tous ont le champ `hidden`). */
const isDasZone = behavior => behavior.type?.startsWith(`${MODULE_ID}.`);

/**
 * Les pièges et leurs relais (0.17.0) : leur détection est à part (adapter/trapped.mjs) — un piège est posé sur sa zone d'effet, son
 * déclencheur et sa source peuvent être ailleurs. Noms écrits ici : adapter/trap-behavior.mjs importe ce fichier.
 */
const TRAP_TYPES = new Set([`${MODULE_ID}.trap`, `${MODULE_ID}.trapTrigger`]);

/** Une zone DAS encore cachée aux joueurs ? (Pas un piège : voir adapter/trapped.mjs.) */
export const behaviorConcealed = behavior => isDasZone(behavior) && !TRAP_TYPES.has(behavior.type) && concealed(behavior.system?.hidden);

/** Une région porte-t-elle une zone DAS encore cachée ? */
export const regionConcealed = region => region.behaviors.some(b => !b.disabled && behaviorConcealed(b));

/** Réglages d'un mur caché (drapeaux), complets. */
export const wallHidden = wall => normalizeHidden(wall.getFlag(MODULE_ID, "hidden") ?? {});

/**
 * Un objet caché d'une scène, sous une forme commune : `{ kind, doc, hidden, tried, target(token) }`. `kind` dit ce qu'on
 * trouve (container, macro, scene, document, secret, ethereal) ; `target(token)` rend le point visé pour la ligne de vue
 * et la distance (en unités de la scène) depuis ce token.
 */
function zoneThing(behavior) {
  const region = behavior.region;
  return {
    kind: behavior.type.slice(MODULE_ID.length + 1),
    key: behavior.uuid,
    doc: behavior,
    hidden: normalizeHidden(behavior.system.hidden),
    tried: behavior.getFlag(MODULE_ID, "tried") ?? [],
    scene: region.parent,
    distance: token => regionDistance(token, region),
    // Le point de la région le plus proche du token : son centre s'il est dedans, sinon le plus proche des sommets.
    aim: token => {
      const c = tokenCenter(token);
      const b = region.bounds;
      const center = { x: b.x + (b.width / 2), y: b.y + (b.height / 2) };
      return region.polygonTree.testPoint(c) ? c : center;
    },
    level: region,
    triedFlag: "tried",
    markFound: () => behavior.update({ "system.hidden.found": true })
  };
}

function wallThing(wall) {
  const [ax, ay, bx, by] = wall.c;
  const a = { x: ax, y: ay }, b = { x: bx, y: by };
  return {
    kind: wallKind(wall),
    key: wall.uuid,
    doc: wall,
    hidden: wallHidden(wall),
    tried: wall.getFlag(MODULE_ID, "tried") ?? [],
    scene: wall.parent,
    distance: token => {
      const scene = token.parent;
      const px = pointSegmentDistance(tokenCenter(token), a, b) - (Math.min(token._source.width, token._source.height) * scene.grid.size / 2);
      return Math.max(0, px) / scene.grid.size * scene.grid.distance;
    },
    // Juste devant le mur, du côté du token : le mur lui-même (un mur éthéré bloque la vue) ne doit pas compter.
    aim: token => {
      const c = tokenCenter(token);
      return stepToward(closestOnSegment(c, a, b), c, 4);
    },
    level: wall,
    triedFlag: "tried",
    markFound: () => wall.setFlag(MODULE_ID, "hidden", { ...wallHidden(wall), found: true })
  };
}

/** Tout ce qui est encore caché sur une scène. */
export function concealedThings(scene) {
  const out = [];
  if ( !scene ) return out;
  for ( const region of scene.regions ) {
    for ( const behavior of region.behaviors ) {
      if ( !behavior.disabled && behaviorConcealed(behavior) ) out.push(zoneThing(behavior));
    }
  }
  for ( const wall of scene.walls ) {
    const h = wallHidden(wall);
    if ( concealed(h) && wallKind(wall) ) out.push(wallThing(wall));
  }
  return out;
}

/** Centre d'un token, en pixels de la scène (positions de `_source`). */
export function tokenCenter(token) {
  const size = token.parent.grid.size;
  return { x: token._source.x + (token._source.width * size / 2), y: token._source.y + (token._source.height * size / 2) };
}

/** Le même niveau ? (V14 : une région ou un mur hors du niveau du token ne se voit pas.) */
function sameLevel(token, doc) {
  const level = token._source.level;
  if ( !level || (typeof doc.includedInLevel !== "function") ) return true;
  return doc.includedInLevel(level);
}

/**
 * Le token voit-il ce point sans mur entre eux ? Testé sur le canevas du client (le MJ actif) : si sa scène affichée n'est
 * pas celle du token, on ne peut pas tester et l'on répond oui.
 */
export function lineOfSight(token, point) {
  const scene = token.parent;
  if ( canvas.scene !== scene ) return true;
  const origin = { ...tokenCenter(token), elevation: token._source.elevation ?? 0 };
  const level = scene.levels?.get?.(token._source.level) ?? canvas.level;
  try {
    return !CONFIG.Canvas.polygonBackends.sight.testCollision(origin, { ...point, elevation: origin.elevation },
      { type: "sight", mode: "any", level });
  } catch {
    return true;
  }
}

/**
 * Is at least part of this box (in grid squares: `{ col, row, w, h }`, what a source's `box()` gives) in the token's line of
 * sight? Its centre and four points near its corners are tried: a wall that hides only part of it does not hide it. Lot 0
 * (audit of 2026-11-26, defect 16): the GM client only checked the distance, so a crafted request searched through a wall.
 * No box (a shop without a token), or a scene the GM client is not viewing: cannot be tested, yes.
 */
export function boxInSight(token, box) {
  if ( !box ) return true;
  const size = token.parent.grid.size;
  const x = box.col * size, y = box.row * size, w = box.w * size, h = box.h * size;
  const inset = 0.25;
  const points = [{ x: x + (w / 2), y: y + (h / 2) },
    ...[[inset, inset], [1 - inset, inset], [inset, 1 - inset], [1 - inset, 1 - inset]].map(([fx, fy]) => ({ x: x + (w * fx), y: y + (h * fy) }))];
  return points.some(point => lineOfSight(token, point));
}

/** Le token atteint-il cet objet : même niveau, à la distance donnée, et en ligne de vue ? */
export function reaches(token, thing, distance) {
  if ( thing.scene !== token.parent ) return false;
  if ( !sameLevel(token, thing.level) ) return false;
  if ( thing.distance(token) > distance ) return false;
  return lineOfSight(token, thing.aim(token));
}

/** La valeur passive d'une compétence (dnd5e : `system.skills.<id>.passive`). */
export function passiveScore(actor, skill) {
  return actor?.system?.skills?.[skill]?.passive ?? 0;
}

/** Les tuiles posées dans une région (leur point d'ancrage dans son polygone) : elles se cachent et se révèlent avec elle. */
export function tilesIn(region) {
  return region.parent.tiles.filter(t => region.polygonTree.testPoint({ x: t.x, y: t.y }) && sameLevelDoc(t, region));
}

function sameLevelDoc(tile, region) {
  const levels = tile.levels;
  if ( !levels?.size || (typeof region.includedInLevel !== "function") ) return true;
  return [...levels].some(id => region.includedInLevel(id));
}

/** Un personnage de joueur (un token qu'un joueur possède) : c'est lui qui découvre. */
export const playerToken = token => !!token?.actor?.hasPlayerOwner;
