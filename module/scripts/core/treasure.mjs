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

// The coins use legacy CR bands. Extras are original optional draws from the open system pack,
// independent of any premium book tables. Themes are retained as GM preferences only.
export const HOARDS = {
  0: { coins: { cp: "6d6 * 100", sp: "3d6 * 100", gp: "2d6 * 10" }, extra: "2d6 * 10", magic: "1d4 - 2" },
  5: { coins: { cp: "2d6 * 100", sp: "2d6 * 1000", gp: "6d6 * 100", pp: "3d6 * 10" }, extra: "3d6 * 50", magic: "1d4 - 1" },
  11: { coins: { gp: "4d6 * 1000", pp: "5d6 * 100" }, extra: "3d6 * 250", magic: "1d6 - 1" },
  17: { coins: { gp: "12d6 * 1000", pp: "8d6 * 1000" }, extra: "3d6 * 1000", magic: "2d4 - 2" }
};
export const THEMES = ["arcana", "armaments", "implements", "relics"];
export const RARITY = {
  0: [[70, "common"], [100, "uncommon"]],
  5: [[60, "uncommon"], [100, "rare"]],
  11: [[70, "rare"], [100, "veryRare"]],
  17: [[75, "veryRare"], [100, "legendary"]]
};
export function rarityFor(band, roll) {
  return RARITY[band].find(([max]) => roll <= max)?.[1] ?? RARITY[band].at(-1)[1];
}
export function themeFor(theme, d4) {
  return THEMES.includes(theme) ? theme : THEMES[Math.min(Math.max(d4, 1), 4) - 1];
}

/** Valeurs des gemmes et des objets d'art du règles 2014 (tables « N GP Gemstones », « N GP Art Objects »). */
export const GEM_VALUES = [5000, 1000, 500, 100, 50, 10];
export const ART_VALUES = [7500, 2500, 750, 250, 25];

/** Valeur d'une pièce en po. */
const GP = { pp: 10, gp: 1, ep: 0.5, sp: 0.1, cp: 0.01 };

/** La créature a-t-elle un trésor (toute préférence, « Individuel », « Tous » ou un thème) ? */
export function hasTreasure(preferences, type) {
  return type === "humanoid" || new Set(preferences ?? []).size > 0;
}


/**
 * Découpe une somme en objets de valeur, du plus précieux au moins précieux, sans dépasser la somme.
 * @param {number} gp          Somme en po.
 * @param {number[]} values    Valeurs possibles, décroissantes.
 * @returns {{ pieces: {value: number, count: number}[], rest: number }}
 */
export function splitValue(gp, values) {
  let rest = Math.floor(gp);
  const pieces = [];
  for ( const value of values ) {
    const count = Math.floor(rest / value);
    if ( count > 0 ) {
      pieces.push({ value, count });
      rest -= count * value;
    }
  }
  return { pieces, rest };
}

/**
 * La forme du trésor individuel : pièces, gemmes et objets d'art.
 * Arcanes → gemmes ; Reliques → objets d'art ; les deux → moitié-moitié ; sinon (Tous, Individuel, Armement,
 * Ustensiles) → pièces. Ce qui ne fait pas une gemme ou un objet entier reste en pièces, dans la monnaie de la ligne.
 * @param {number} amount        Montant tiré, dans `denom`.
 * @param {string} denom         Monnaie de la ligne (« gp » ou « pp »).
 * @param {Iterable<string>} preferences
 * @returns {{ coins: object, gems: {value: number, count: number}[], art: {value: number, count: number}[] }}
 */
export function shapeTreasure(amount, denom, preferences) {
  const prefs = new Set(preferences ?? []);
  const total = Math.floor(amount * GP[denom]);
  let gemShare = 0;
  let artShare = 0;
  if ( prefs.has("arcana") && prefs.has("relics") ) { gemShare = Math.floor(total / 2); artShare = total - gemShare; }
  else if ( prefs.has("arcana") ) gemShare = total;
  else if ( prefs.has("relics") ) artShare = total;
  const gems = splitValue(gemShare, GEM_VALUES);
  const art = splitValue(artShare, ART_VALUES);
  const leftover = (total - gemShare - artShare) + gems.rest + art.rest;
  return { coins: toCoins(leftover, denom), gems: gems.pieces, art: art.pieces };
}

/** Une somme en po exprimée dans la monnaie de la ligne : des pp (et le reste en po), ou des po. */
export function toCoins(gp, denom) {
  if ( denom === "pp" ) return { pp: Math.floor(gp / 10), gp: gp % 10 };
  return { gp };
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
