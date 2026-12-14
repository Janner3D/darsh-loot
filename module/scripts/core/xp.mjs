/** 2014 encounter rewards. Party rewards split actual XP, not adjusted encounter difficulty. */
/** When XP is given (world setting `xpWhen`). */
export const XP_WHEN = Object.freeze(["semi", "auto", "kill", "manual"]);

/** How it is divided (world setting `xpSplit`). */
export const XP_SPLIT = Object.freeze(["equal", "level", "weight"]);

/** Public 2014 Basic Rules, Building Combat Encounters. Index by character level.
 * https://www.dndbeyond.com/sources/dnd/basic-rules-2014/building-combat-encounters
 * The system's three-column table uses different thresholds even in Legacy mode.
 */
export const DIFFICULTIES = Object.freeze(["easy", "medium", "hard", "deadly"]);
export const XP_THRESHOLDS = Object.freeze([
  [0, 0, 0, 0], [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500],
  [250, 500, 750, 1100], [300, 600, 900, 1400], [350, 750, 1100, 1700], [450, 900, 1400, 2100],
  [550, 1100, 1600, 2400], [600, 1200, 1900, 2800], [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500],
  [1100, 2200, 3400, 5100], [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400], [1600, 3200, 4800, 7200],
  [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700]
].map(Object.freeze));

/** How many records the world keeps besides the pending ones. */
export const KEEP_RECORDS = 20;

const whole = n => Math.max(0, Math.floor(Number(n) || 0));

/**
 * The XP span of a character's current level: from the XP that reached it to the XP of the next one (dnd5e's
 * `CHARACTER_EXP_LEVELS`, index = level − 1). At the last level, the span of the level before it.
 * @param {number} level
 * @param {number[]} table
 */
export function levelSpan(level, table) {
  const n = table?.length ?? 0;
  if ( n < 2 ) return 1;
  const l = Math.min(Math.max(1, Math.floor(Number(level) || 1)), n - 1);
  return Math.max(1, table[l] - table[l - 1]);
}

/**
 * Divides `total` XP between `recipients` (and `allies`, NPCs who count as a share but receive nothing).
 * - `equal` (the DMG): the same share for everyone;
 * - `level` (« same progression »): each share in proportion to the XP span of the character's current level, so that everyone
 *   moves the same fraction towards the next level; an ally weighs the average of the characters;
 * - `weight`: each share in proportion to a coefficient set by the GM (0 = nothing); an ally weighs 1.
 * Every share is rounded down. What does not divide goes to the party's pool (`remainder: "party"`) or is lost (`"lost"`); the
 * allies' shares are always lost. Nothing is created: shares + toParty + lost === total.
 * @param {number} total
 * @param {{ id: string, span?: number, weight?: number }[]} recipients
 * @param {{ mode?: string, allies?: number, remainder?: "party"|"lost" }} [options]
 * @returns {{ total: number, shares: Record<string, number>, toParty: number, lost: number, allies: number }}
 */
export function splitXP(total, recipients, { mode="equal", allies=0, remainder="party" }={}) {
  total = whole(total);
  allies = whole(allies);
  const shares = Object.fromEntries(recipients.map(r => [r.id, 0]));
  const out = { total, shares, toParty: 0, lost: 0, allies: 0 };
  if ( !total ) return out;
  const weightOf = r => {
    if ( mode === "level" ) return Math.max(1, Number(r.span) || 1);
    if ( mode === "weight" ) return Math.max(0, Number(r.weight ?? 1) || 0);
    return 1;
  };
  const weights = recipients.map(weightOf);
  const sum = weights.reduce((a, b) => a + b, 0);
  const allyWeight = (mode === "level") ? (recipients.length ? sum / recipients.length : 1) : 1;
  const all = sum + (allies * allyWeight);
  if ( !(all > 0) ) { out.lost = total; return out; }
  let given = 0;
  recipients.forEach((r, i) => {
    const xp = Math.floor((total * weights[i]) / all);
    shares[r.id] = xp;
    given += xp;
  });
  out.allies = allies ? Math.floor((total * allies * allyWeight) / all) : 0;
  const rest = total - given - out.allies;
  if ( (remainder === "party") && recipients.length ) out.toParty = rest;
  out.lost = out.allies + ((remainder === "party") && recipients.length ? 0 : rest);
  return out;
}

/** Add individual thresholds rather than rounding the average level of a mixed party. */
export function challengeXP(levels, difficulty, table=XP_THRESHOLDS) {
  const column = DIFFICULTIES.indexOf(difficulty);
  if ( column < 0 || !table?.length ) return 0;
  return levels.reduce((sum, level) => sum + whole(table[Math.min(table.length - 1, Math.max(1, whole(level)))]?.[column]), 0);
}

/** A foe counts once it is defeated: dead, marked defeated in the tracker, or out of hit points. */
export function isDefeated({ dead=false, defeated=false, hp=null }={}) {
  return !!(dead || defeated || ((hp !== null) && (Number(hp) <= 0)));
}

/**
 * The XP still to give in a record: the foes ticked and not yet awarded, plus the bonus. `again`: every foe ticked, awarded or
 * not (a forced second award). `only`: these foes alone (keys), without the bonus (« per kill »).
 * @returns {{ foes: object[], xp: number, bonus: number }}
 */
export function pendingXP(record, { again=false, only=null }={}) {
  const keys = only ? new Set(only) : null;
  const foes = (record?.foes ?? []).filter(f => f.include && (again || !f.awarded) && (!keys || keys.has(f.key)));
  const bonus = keys ? 0 : whole(record?.bonus);
  const xp = foes.reduce((s, f) => s + whole(f.xp), 0) + bonus;
  return { foes, xp, bonus };
}

/** The characters who receive XP in a record: ticked. */
export const recipientsOf = record => (record?.members ?? []).filter(m => m.include);

/** The NPC allies who take a share: ticked. */
export const alliesOf = record => (record?.allies ?? []).filter(a => a.include);

/**
 * What the world keeps: every pending or open record, and the `keep` most recent others.
 * @param {object[]} records
 */
export function pruneRecords(records, keep=KEEP_RECORDS) {
  // Lot 3: a record whose loot is not distributed yet is live too.
  const live = r => ["pending", "open"].includes(r.status) || (r.loot?.status === "pending");
  const done = records.filter(r => !live(r)).sort((a, b) => (b.time ?? 0) - (a.time ?? 0)).slice(0, keep);
  const kept = new Set([...records.filter(live), ...done]);
  return records.filter(r => kept.has(r));
}

/** The level a character reaches with this XP (dnd5e's `CHARACTER_EXP_LEVELS`): the count of thresholds at or below it. */
export function levelForXP(xp, table) {
  if ( !table?.length ) return 0;
  return Math.max(1, table.filter(t => xp >= t).length);
}

/**
 * Does this award newly let the character go up a level? True when it crosses a threshold and the level it allows is above
 * the character's current one.
 * @param {{ level: number, before: number, after: number }} character
 * @param {number[]} table
 */
export function canLevelUp({ level, before, after }, table) {
  const allowed = levelForXP(after, table);
  return (allowed > levelForXP(before, table)) && (allowed > (Number(level) || 0));
}
