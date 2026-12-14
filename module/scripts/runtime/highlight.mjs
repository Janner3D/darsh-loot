/**
 * Surbrillance façon BG3 (SPEC §3.12) : tant qu'on tient la touche de surbrillance **de Foundry** (Alt par défaut, raccourci
 * du cœur `core.highlight`), tout ce qui est interactif brille — zones DAS (cachettes trouvées en or), cadavres
 * fouillables, tas au sol. On écoute le hook public `highlightObjects` (client/canvas/board.mjs:1856) : la touche suit le
 * réglage de chacun, pas de raccourci à nous.
 *
 * - **Hors combat seulement** : en combat, Alt est la touche d'avantage que lit le moteur ; on n'y ajoute rien (le moteur
 *   reste prioritaire).
 * - **Exception : un piège repéré** (pas désamorcé) est dessiné **en rouge en permanence**, sans touche et en combat. 0.17.0 : son
 *   déclencheur et sa source se repèrent chacun ; une source repérée montre aussi la **zone d'effet**, en orange.
 * - Forme : la zone qui contient une tuile visible prend le **contour de l'image** de la tuile (adapter/tile-outline.mjs,
 *   gardé en cache) ; sinon les polygones de la région ; un cadavre, un anneau sous son token.
 * - Tout est dessiné dans un conteneur de `canvas.interface` qui **ne prend aucun évènement** (`eventMode = "none"`) : leçon
 *   de `coc7-dialogues` 0.13.1, où des dessins interactifs empêchaient le MJ d'attraper ce qui était dessous.
 */
import { setting } from "../shared.mjs";
import { route } from "./router.mjs";
import { sceneContainers, CONTAINER_TYPE } from "../adapter/container-behavior.mjs";
import { sceneZones } from "../adapter/zone-behaviors.mjs";
import { behaviorConcealed, tilesIn } from "../adapter/hidden.mjs";
import { tileShape } from "../adapter/tile-outline.mjs";
import { searchableCorpse, lootView } from "../adapter/dnd5e.mjs";
import { mayHaveTreasure } from "../adapter/treasure.mjs";
import { trappedThings, handleKnown, sourceKnown, allTraps, wallEnds, clickTrapsOn } from "../adapter/trapped.mjs";
import { concealed } from "../core/hidden.mjs";
import { coalesce } from "../core/pace.mjs";
import { regionSeen, placeSeen, doorSeen } from "../adapter/sight.mjs";

/** Couleurs : neutre pour une zone ou un cadavre, or pour une cachette trouvée, mauve (MJ seulement) pour ce qui est encore caché. */
const COLORS = { zone: 0xf2e3b3, found: 0xf0b429, concealed: 0x9d8cd6, trap: 0xe0312b, effect: 0xf08c2b };

let layer = null;
let active = false;
/** 2026-11-05 : ce que la souris survole (une région, une tuile, un token), dessiné très légèrement ; null : rien. */
let hovered = null;
const shapes = new Map();   // contour d'une tuile, par clé (id, image, position, taille, rotation)

const inCombat = () => game.combat?.started === true;

/* ---- ce qui brille ---- */

/** Un coffre tiré, ouvert et vide ne brille plus (même règle que son curseur). */
function containerWorthIt(behavior) {
  if ( behavior.type !== CONTAINER_TYPE ) return true;
  const actor = behavior.system.actor ? fromUuidSync(behavior.system.actor, { strict: false }) : null;
  return !(behavior.system.rolled && !behavior.system.locked && actor && lootView(actor).empty);
}

/** Les zones DAS visibles pour ce client sur le niveau affiché, avec leur couleur. */
function zonesToDraw(scene) {
  const out = [];
  for ( const behavior of [...sceneContainers(scene), ...sceneZones(scene)] ) {
    const region = behavior.region;
    if ( !region?.viewed || !containerWorthIt(behavior) ) continue;
    // 0.17.0 : chez un joueur, seulement ce qu'il voit (pas à travers le brouillard, les murs ni les toits).
    if ( !regionSeen(region) ) continue;
    const hidden = behavior.system.hidden;
    const color = behaviorConcealed(behavior) ? COLORS.concealed : (hidden?.enabled ? COLORS.found : COLORS.zone);
    out.push({ region, color });
  }
  // Étape 13 : un levier piégé sans mécanisme (le déclencheur au clic d'un piège) brille comme une zone, tant que son piège n'est pas
  // repéré (repéré, il est déjà rouge).
  for ( const region of scene?.regions ?? [] ) {
    if ( !region.viewed || (region.hidden && !game.user.isGM) || out.some(o => o.region === region) || !regionSeen(region) ) continue;
    const traps = clickTrapsOn(region).filter(h => !h.trap.disarmed);
    if ( traps.length && !traps.some(handleKnown) ) out.push({ region, color: COLORS.zone });
  }
  return out;
}

/** Une région ou une tuile est-elle sur le niveau affiché, visible pour ce client ? */
const placeViewed = doc => (["Tile", "Token"].includes(doc.documentName) ? !!doc.object?.visible : !!doc.viewed);

/**
 * Ce qui est repéré des pièges, sur le niveau affiché : les déclencheurs (régions des zones « DAS · Piège », coffres) et les sources
 * (régions ou tuiles), en rouge ; les zones d'effet dont la source est repérée, en orange. Les portes sont dessinées à part
 * (`doorsToDraw`). Avec `concealedToo` (le MJ, touche tenue), ce qui est encore caché, en mauve.
 * @returns {{ place: RegionDocument|TileDocument, color: number }[]}
 */
function trapsToDraw(concealedToo=false) {
  const out = [];
  const add = (place, color) => {
    // 0.17.0 : chez un joueur, seulement ce qu'il voit — sinon les pièges repérés de toute la carte encombrent la vue.
    if ( place && placeViewed(place) && placeSeen(place) && !out.some(o => o.place === place) ) out.push({ place, color });
  };
  for ( const h of allTraps(canvas.scene) ) {
    if ( h.trap.disarmed ) continue;
    const trigger = h.wall ? null : h.triggerRegion;
    if ( handleKnown(h) ) add(trigger, COLORS.trap);
    else if ( concealedToo ) add(trigger, COLORS.concealed);
    if ( h.source.doc ) {
      if ( sourceKnown(h) ) add(h.source.doc, COLORS.trap);
      else if ( concealedToo ) add(h.source.doc, COLORS.concealed);
    }
    if ( sourceKnown(h) ) add(h.effectRegion, COLORS.effect);
  }
  return out;
}

/** Les polygones d'un endroit de piège : une région (ou le contour de sa tuile), le contour d'une tuile, ou les cases d'un token. */
function placePolygons(place) {
  if ( place.documentName === "Tile" ) return [tileOutline(place)];
  // Un token piège (0.17.0) : le cadre de ses cases.
  if ( place.documentName === "Token" ) {
    const r = place.object?.bounds;
    return r ? [[r.x, r.y, r.right, r.y, r.right, r.bottom, r.x, r.bottom]] : [];
  }
  return regionPolygons(place);
}

/** Une porte est-elle sur le niveau affiché ? */
const wallViewed = wall => !canvas.level || (typeof wall.includedInLevel !== "function") || wall.includedInLevel(canvas.level.id);

/** Les portes au piège repéré (rouge permanent) ; avec `concealedToo`, le MJ voit aussi celles au piège encore caché. */
function doorsToDraw(concealedToo=false) {
  return trappedThings(canvas.scene).filter(h => h.wall && !h.trap.disarmed && wallViewed(h.wall) && doorSeen(h.wall)
    && (handleKnown(h) || (concealedToo && concealed(h.hidden))));
}

/** Une porte piégée : un trait épais le long du mur. */
function drawDoor(g, wall, color) {
  const [a, b] = wallEnds(wall);
  g.lineStyle({ width: 14, color, alpha: 0.25, cap: PIXI.LINE_CAP.ROUND });
  g.moveTo(a.x, a.y).lineTo(b.x, b.y);
  g.lineStyle({ width: 5, color, alpha: 0.95, cap: PIXI.LINE_CAP.ROUND });
  g.moveTo(a.x, a.y).lineTo(b.x, b.y);
}

/** Les cadavres qu'on peut fouiller, visibles pour ce client. */
function corpsesToDraw() {
  if ( !game.user.isGM && (setting("whoLoots") === "gm") ) return [];
  return (canvas.tokens?.placeables ?? []).filter(t => t.visible && searchableCorpse(t.document) && t.actor
    && (!lootView(t.actor).empty || (setting("autoTreasure") && mayHaveTreasure(t.actor))));
}

/** Le contour de l'image d'une tuile, en cache tant qu'elle ne bouge ni ne change d'image. */
function tileOutline(tile) {
  const key = [tile.id, tile.texture?.src, tile.x, tile.y, tile.width, tile.height, tile.rotation].join("|");
  if ( !shapes.has(key) ) shapes.set(key, tileShape(tile).points);
  return shapes.get(key);
}

/** Les polygones à dessiner pour une région : le contour de sa tuile visible s'il y en a une, sinon ses propres polygones. */
function regionPolygons(region) {
  const tile = tilesIn(region).find(t => t.object?.visible);
  if ( tile ) return [tileOutline(tile)];
  return (region.polygons ?? []).map(p => p.points);
}

/* ---- dessin ---- */

function ensureLayer() {
  if ( layer && !layer.destroyed && layer.parent ) return layer;
  layer = new PIXI.Container();
  layer.eventMode = "none";
  layer.interactiveChildren = false;
  canvas.interface.addChild(layer);
  return layer;
}

/** Un liseré lumineux : un trait large et pâle, un trait fin et franc, un voile très léger. */
function drawOutline(g, points, color) {
  if ( !points || (points.length < 6) ) return;
  g.lineStyle({ width: 10, color, alpha: 0.18, join: PIXI.LINE_JOIN.ROUND });
  g.drawPolygon(points);
  g.lineStyle({ width: 3, color, alpha: 0.95, join: PIXI.LINE_JOIN.ROUND });
  g.beginFill(color, 0.1);
  g.drawPolygon(points);
  g.endFill();
}

/** Le survol : un trait fin et pâle, un voile à peine visible. */
function drawHover(g, place) {
  if ( place.documentName === "Token" ) {
    const t = place.object;
    if ( !t?.visible ) return;
    g.lineStyle({ width: 2, color: COLORS.zone, alpha: 0.35 });
    g.beginFill(COLORS.zone, 0.05);
    g.drawCircle(t.center.x, t.center.y, Math.max(t.w, t.h) / 2);
    g.endFill();
    return;
  }
  const polygons = (place.documentName === "Tile") ? [tileOutline(place)] : regionPolygons(place);
  for ( const points of polygons ) {
    if ( !points || (points.length < 6) ) continue;
    g.lineStyle({ width: 2, color: COLORS.zone, alpha: 0.35, join: PIXI.LINE_JOIN.ROUND });
    g.beginFill(COLORS.zone, 0.05);
    g.drawPolygon(points);
    g.endFill();
  }
}

/**
 * What the mouse hovers (runtime/pointer.mjs, only what has a cursor: visible, interactive): redrawn when it changes. In combat too since
 * 0.25.0 — the pointer then only gives what `combatLoot` opens. Not while the key already makes everything glow.
 */
export function setHover(place) {
  const next = place || null;
  if ( next === hovered ) return;
  hovered = next;
  redraw();
}

function drawCorpse(g, token) {
  const { x, y } = token.center;
  const r = Math.max(token.w, token.h) / 2;
  g.lineStyle({ width: 10, color: COLORS.zone, alpha: 0.18 });
  g.drawCircle(x, y, r);
  g.lineStyle({ width: 3, color: COLORS.zone, alpha: 0.95 });
  g.drawCircle(x, y, r);
}

/** Redessine (ou efface) la surbrillance. */
export function redraw() {
  if ( !canvas.ready ) return;
  const container = ensureLayer();
  for ( const child of container.removeChildren() ) child.destroy();
  const g = new PIXI.Graphics();
  g.eventMode = "none";
  // Toujours : les pièges repérés, en rouge (le MJ voit aussi, en mauve avec la touche, ceux qui sont encore cachés).
  for ( const { place, color } of trapsToDraw(active && !inCombat() && game.user.isGM) ) {
    for ( const points of placePolygons(place) ) drawOutline(g, points, color);
  }
  for ( const h of doorsToDraw() ) drawDoor(g, h.wall, COLORS.trap);
  if ( active && !inCombat() ) {
    for ( const { region, color } of zonesToDraw(canvas.scene) ) {
      for ( const points of regionPolygons(region) ) drawOutline(g, points, color);
    }
    if ( game.user.isGM ) {
      for ( const h of doorsToDraw(true) ) if ( !handleKnown(h) ) drawDoor(g, h.wall, COLORS.concealed);
    }
    for ( const token of corpsesToDraw() ) drawCorpse(g, token);
  } else if ( hovered && !hovered.destroyed ) {
    try { drawHover(g, hovered); } catch { hovered = null; }
  }
  container.addChild(g);
}

function onHighlight(on) {
  active = !!on;
  redraw();
}

/** Ce qui est dessiné, pour les tests : nombre de zones et de cadavres. */
export function highlightState() {
  return { active, combat: inCombat(), traps: trapsToDraw().filter(t => t.color === COLORS.trap).length,
    effects: trapsToDraw().filter(t => t.color === COLORS.effect).length, doors: doorsToDraw().length, zones: active ? zonesToDraw(canvas.scene).length : 0,
    corpses: active ? corpsesToDraw().length : 0, drawn: layer?.children?.[0]?.geometry?.graphicsData?.length ?? 0 };
}

/** How long a burst of document updates is gathered before the one redraw it gets (ms). */
const REDRAW_MS = 50;
const redrawLater = coalesce(() => redraw(), REDRAW_MS);

export function registerHighlight() {
  route("highlightObjects", "highlight", onHighlight);
  route("canvasReady", "highlight", () => { layer = null; active = false; hovered = null; shapes.clear(); redraw(); });
  route("canvasTearDown", "highlight", () => { layer = null; active = false; hovered = null; });
  // Tant que la touche est tenue : ce qui change sous les yeux (coffre vidé, cachette trouvée, mort, combat).
  for ( const hook of ["updateRegionBehavior", "createRegionBehavior", "deleteRegionBehavior", "createRegion", "deleteRegion", "updateRegion", "updateTile", "updateToken",
    "updateWall", "deleteWall",
    "updateActor", "createActiveEffect", "deleteActiveEffect", "updateCombat", "deleteCombat", "createCombat"] ) {
    // Les pièges repérés sont dessinés en permanence : on redessine toujours (ce n'est qu'un trait par zone).
    // Lot 0 (audit of 2026-11-26, defect 23): but not once per event — `updateToken` and `updateActor` fire for the whole world,
    // in bursts (a combat round, a movement), and each one redrew every outline. A burst now gives one redraw (core/pace.mjs).
    route(hook, "highlight", redrawLater);
  }
  // 0.17.0 : ce que voit un joueur change quand ses tokens bougent ou qu'une porte s'ouvre — les pièges repérés suivent sa vue.
  const redrawSoon = foundry.utils.debounce(() => redraw(), 60);
  route("sightRefresh", "highlight", () => { if ( !game.user.isGM ) redrawSoon(); });
}
