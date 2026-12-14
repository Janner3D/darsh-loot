/**
 * Nécromancie (SPEC §3.4) — règles pures, testées par tests/necromancy.test.mjs.
 *
 * *Animation des morts* (PHB 2014) : « un tas d'ossements ou le cadavre d'un humanoïde de taille Petite ou Moyenne », à
 * 10 ft, devient un Squelette ou un Zombi (SRD 2014) sous le contrôle du lanceur. *Doigt de mort* relève un
 * humanoïde tué en Zombi. Le module fournit l'acte ; le moteur annonce le sort lancé sur sa cible (hook générique
 * `dnd5e-combat.summonOnTargets`, son §118) et ce module relève le cadavre (runtime/necromancy.mjs).
 */

/** The system's legacy SRD creature pack. Its document IDs are opaque, including in translated worlds. */
export const UNDEAD_PACK = "dnd5e.monsters";
export const UNDEAD = Object.freeze({
  skeleton: "nU8GN8La8DCt8SDb",
  zombie: "NAISFPoNNgUCsEyW"
});

/** Portée d'Animation des morts, en pieds. */
export const SPELL_RANGE_FT = 10;

/** Tailles admises (CONFIG.DND5E.actorSizes). */
export const RAISABLE_SIZES = new Set(["sm", "med"]);

/**
 * Les sorts qui relèvent un cadavre, par identifiant dnd5e (PHB 2014, activités « summon ») :
 *  - *Animation des morts* : profils Squelette et Zombi, 10 ft, humanoïde Petit ou Moyen ;
 *  - *Doigt de mort* : activité « Relever un zombi », portée « n'importe laquelle » (le sort a tué la cible), un humanoïde de
 *    toute taille.
 * `rangeFt` null : pas de limite de portée.
 */
export const RAISING_SPELLS = Object.freeze({
  "animate-dead": Object.freeze({ kinds: Object.freeze(["skeleton", "zombie"]), rangeFt: SPELL_RANGE_FT, sizes: RAISABLE_SIZES }),
  "finger-of-death": Object.freeze({ kinds: Object.freeze(["zombie"]), rangeFt: null, sizes: null })
});

/**
 * Ce cadavre peut-il être relevé ? Un humanoïde de taille Petite ou Moyenne (Animation des morts, et le bouton du MJ) ; par
 * `spell`, les règles de ce sort.
 */
export function canAnimate({ type, size }, spell=null) {
  const sizes = spell ? (RAISING_SPELLS[spell]?.sizes ?? null) : RAISABLE_SIZES;
  if ( spell && !RAISING_SPELLS[spell] ) return false;
  return (type === "humanoid") && (!sizes || sizes.has(size));
}

/**
 * Le mort-vivant qu'un sort relève, d'après le profil d'invocation choisi chez le joueur (fenêtre de dnd5e) : un sort à un seul
 * mort-vivant le donne ; sinon le profil se lit par l'acteur qu'il désigne (`…phbmobSkeleton00`, quelle que soit la langue),
 * puis par son nom. null : aucun.
 * @param {string} spell                                  Identifiant dnd5e du sort.
 * @param {{uuid?: string, name?: string}|null} profile
 */
export function undeadKindOf(spell, profile) {
  const kinds = RAISING_SPELLS[spell]?.kinds;
  if ( !kinds ) return null;
  if ( kinds.length === 1 ) return kinds[0];
  const id = profile?.uuid?.split(".").at(-1);
  const legacy = kinds.find(kind => UNDEAD[kind] === id);
  if ( legacy ) return legacy;
  for ( const text of [profile?.uuid, profile?.name] ) {
    const found = kinds.find(kind => new RegExp(kind, "i").test(String(text ?? "")));
    if ( found ) return found;
  }
  return null;
}

/** Déplacés dans core/units.mjs (0.15.3) ; réexportés pour les appelants existants. */
export { METRIC_UNITS, feetToSceneUnits } from "./units.mjs";

/** Creating undead, not reasserting control of existing undead. */
export function raisingLimit(spell, castLevel) {
  if ( spell === "finger-of-death" ) return 1;
  if ( spell !== "animate-dead" ) return 0;
  const level = Math.max(3, Math.min(9, Math.trunc(Number(castLevel) || 3)));
  return 1 + 2 * (level - 3);
}


export const CONTROL_SECONDS = 24 * 60 * 60;

/** Renewal is an alternative to creating undead and starts a fresh day at the time of casting. */
export function renewalLimit(level) {
  return raisingLimit("animate-dead", level) + 3;
}

export function canRenew(mark, caster, now) {
  return !!caster && mark?.spell === "animate-dead" && mark.by === caster && !mark.expired
    && Number.isFinite(mark.until) && now < mark.until;
}

/** Remove only the owner grants made when this undead was created. Preserve unrelated permissions. */
export function expiredControl(mark, now, ownership, ownerLevel) {
  if ( mark?.spell !== "animate-dead" || mark.expired || !Number.isFinite(mark.until) || now < mark.until ) return null;
  return (mark.grants ?? []).filter(id => ownership?.[id] === ownerLevel);
}

/** Only direct, applied damage to an actual target counts. Death status is rechecked separately. */
export function lethalTarget(resolution) {
  if ( resolution?.step !== "done" || !resolution.id || !resolution.source ) return null;
  return resolution.log?.find(e => e.at === "applyDamage" && !e.kind && e.before?.value > 0 && e.after?.value === 0
    && resolution.targets?.some(t => t.token === e.token && t.actor === e.actor && !t.unaffected && t.damage?.applied > 0)) ?? null;
}

/** In combat wait for the caster, even if the spell was cast outside that actor's own turn. */
export function riseDue(job, combat, now, extra=0) {
  if ( !job ) return false;
  if ( !job.combat || !combat?.started ) return now >= job.time + 6;
  if ( combat.id !== job.combat || combat.combatant?.tokenId !== job.casterId ) return false;
  return combat.round > job.round || (combat.round === job.round && (combat.turn > job.turn
    || (combat.turn === job.turn && extra > (job.extra ?? 0))));
}
