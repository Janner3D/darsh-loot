/** 2014 coin rolls. Each purse can contain multiple denominations. */
const tier = cr => Number(cr) >= 17 ? 17 : Number(cr) >= 11 ? 11 : Number(cr) >= 5 ? 5 : 0;
const PURSES = {
  0: [[30, { cp: "5d6" }], [60, { sp: "4d6" }], [70, { ep: "3d6" }], [95, { gp: "3d6" }], [100, { pp: "1d6" }]],
  5: [[30, { cp: "4d6 * 100", ep: "1d6 * 10" }], [60, { sp: "6d6 * 10", gp: "2d6 * 10" }],
    [70, { ep: "3d6 * 10", gp: "2d6 * 10" }], [95, { gp: "4d6 * 10" }], [100, { gp: "2d6 * 10", pp: "3d6" }]],
  11: [[20, { sp: "4d6 * 100", gp: "1d6 * 100" }], [35, { ep: "1d6 * 100", gp: "1d6 * 100" }],
    [75, { gp: "2d6 * 100", pp: "1d6 * 10" }], [100, { gp: "2d6 * 100", pp: "2d6 * 10" }]],
  17: [[15, { ep: "2d6 * 1000", gp: "8d6 * 100" }], [55, { gp: "1d6 * 1000", pp: "1d6 * 100" }],
    [100, { gp: "1d6 * 1000", pp: "2d6 * 100" }]]
};

export function individualRow(cr, percentile) {
  return PURSES[tier(cr)].find(([upper]) => percentile <= upper)?.[1] ?? {};
}

export const HOARDS = {
  0: { coins: { cp: "6d6 * 100", sp: "3d6 * 100", gp: "2d6 * 10" } },
  5: { coins: { cp: "2d6 * 100", sp: "2d6 * 1000", gp: "6d6 * 100", pp: "3d6 * 10" } },
  11: { coins: { gp: "4d6 * 1000", pp: "5d6 * 100" } },
  17: { coins: { gp: "12d6 * 1000", pp: "8d6 * 1000" } }
};

// One percentile selects both the valuables and all the magic draws.
// Upper bounds correspond to the profiles in order, right-aligned for short rows.
const PLANS = {
  0: {
    empty: 6,
    profiles: [["Gem", 10, "2d6"], ["Art", 25, "2d4"], ["Gem", 50, "2d6"]],
    groups: [
      [[16, 26, 36]], [[44, 52, 60], ["A", "1d6"]], [[65, 70, 75], ["B", "1d4"]],
      [[78, 80, 85], ["C", "1d4"]], [[92, 97], ["F", "1d4"]], [[99, 100], ["G"]]
    ]
  },
  5: {
    empty: 4,
    profiles: [["Art", 25, "2d4"], ["Gem", 50, "3d6"], ["Gem", 100, "3d6"], ["Art", 250, "2d4"]],
    groups: [
      [[10, 16, 22, 28]], [[32, 36, 40, 44], ["A", "1d6"]], [[49, 54, 59, 63], ["B", "1d4"]],
      [[66, 69, 72, 74], ["C", "1d4"]], [[76, 78, 79, 80], ["D"]], [[84, 88, 91, 94], ["F", "1d4"]],
      [[96, 98], ["G", "1d4"]], [[99, 100], ["H"]]
    ]
  },
  11: {
    empty: 3,
    profiles: [["Art", 250, "2d4"], ["Art", 750, "2d4"], ["Gem", 500, "3d6"], ["Gem", 1000, "3d6"]],
    groups: [
      [[6, 9, 12, 15]], [[19, 23, 26, 29], ["A", "1d4"], ["B", "1d6"]], [[35, 40, 45, 50], ["C", "1d6"]],
      [[54, 58, 62, 66], ["D", "1d4"]], [[68, 70, 72, 74], ["E"]], [[76, 78, 80, 82], ["F"], ["G", "1d4"]],
      [[85, 88, 90, 92], ["H", "1d4"]], [[94, 96, 98, 100], ["I"]]
    ]
  },
  17: {
    empty: 2,
    profiles: [["Gem", 1000, "3d6"], ["Art", 2500, "1d10"], ["Art", 7500, "1d4"], ["Gem", 5000, "1d8"]],
    groups: [
      [[5, 8, 11, 14], ["C", "1d8"]], [[22, 30, 38, 46], ["D", "1d6"]], [[52, 58, 63, 68], ["E", "1d6"]],
      [[69, 70, 71, 72], ["G", "1d4"]], [[74, 76, 78, 80], ["H", "1d4"]], [[85, 90, 95, 100], ["I", "1d4"]]
    ]
  }
};

export function hoardExtras(cr, percentile) {
  const { empty, profiles, groups } = PLANS[tier(cr)];
  if ( percentile <= empty ) return { valuable: null, magic: [] };
  const [bounds, ...magic] = groups.find(([limits]) => percentile <= limits.at(-1));
  const [kind, value, dice] = profiles.at(bounds.findIndex(max => percentile <= max) - bounds.length);
  return { valuable: { kind, value, dice }, magic };
}

/** La créature a-t-elle un trésor (toute préférence, « Individuel », « Tous » ou un thème) ? */
export function hasTreasure(preferences, type) {
  return type === "humanoid" || new Set(preferences ?? []).size > 0;
}

/** Original pocket draws from the system's 2014 equipment pack. */
export const POCKETS = [
  { range: [1, 4], items: [] },
  { range: [5, 5], items: [{ id: "f4w4GxBi0nYXmhX4", quantity: "1d3" }] },
  { range: [6, 6], items: [{ id: "0NoBBP3MMkvJlwZY", quantity: "1d2" }] },
  { range: [7, 7], items: [{ id: "BnOCLuNWhVvzHLjl", quantity: 1 }, { id: "DNOSEAvF4Oh1DlWy", quantity: 1 }] },
  { range: [8, 8], items: [{ id: "YwlHI3BVJapz4a3E", quantity: 1 }] },
  { range: [9, 9], items: [{ id: "5fJn3LQ2eQG7luEO", quantity: 1 }, { id: "z67d1DZzqDPmgEwP", quantity: 1 }] },
  { range: [10, 10], items: [], trinket: true }
];
export const POCKETS_FORMULA = "1d10";

/** Types de créature qui ont des poches. */
export const POCKET_TYPES = new Set(["humanoid"]);

/** La ligne d'une table à plages pour un résultat de dé. */
export function pickRange(table, roll) {
  return table.find(row => (roll >= row.range[0]) && (roll <= row.range[1])) ?? null;
}

/**
 * Nom court d'un résultat de table en texte : sans HTML, sans la précision entre parenthèses
 * (« Hematite (gray black) » → « Hematite »).
 */
export function shortName(text) {
  const plain = String(text ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
  return plain.replace(/\s*\([^)]*\)\s*$/, "").trim() || plain;
}

/** Le premier lien `@UUID[...]` vers un objet dans un texte de résultat (tables d'objets magiques du DMG). */
export function linkedItemUuid(text) {
  const match = /@UUID\[([^\]]+\.Item\.[^\].]+)\]/.exec(String(text ?? ""));
  return match?.[1] ?? null;
}
