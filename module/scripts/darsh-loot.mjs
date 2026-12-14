/**
 * Butin et commerce (darsh-loot) — point d'entrée. Voir SPEC.md.
 */
import { legacyWorld } from "./adapter/engine.mjs";
import { MODULE_ID, log } from "./shared.mjs";
import { registerSettings } from "./runtime/settings.mjs";
import { registerSettingsWindow } from "./runtime/settings-window.mjs";
import { registerObjectSize } from "./runtime/object-size.mjs";
import { registerPileFrame } from "./runtime/pile-frame.mjs";
import { registerLootMarkInit, registerLootMark } from "./runtime/loot-mark.mjs";
import { objectInteractions, registerObjectInteractions } from "./runtime/object-interactions.mjs";
import { registerTake, requestTake } from "./runtime/take.mjs";
import { registerOperations, reportInterrupted } from "./runtime/operations.mjs";
import { registerTreasure, ensureRolled } from "./runtime/treasure.mjs";
import { registerContainersInit, registerContainers, ensureContainer, requestUnlock } from "./runtime/containers.mjs";
import { registerCorpses, openLoot } from "./runtime/corpses.mjs";
import { registerWindows, openSource, visitSource } from "./runtime/open.mjs";
import { registerShareInit, requestShareCoins } from "./runtime/share.mjs";
import { registerGiveInit, requestGive } from "./runtime/give.mjs";
import { registerDepositInit, requestDeposit, acceptsDeposit } from "./runtime/deposit.mjs";
import { registerRewardsInit, registerRewards, rewardsApi } from "./runtime/rewards.mjs";
import { registerEndLootInit, endLootApi } from "./runtime/end-loot.mjs";
import { registerPointer } from "./runtime/pointer.mjs";
import { registerZonesInit, runZone } from "./runtime/zones.mjs";
import { registerMechanismsInit, actuate, resetMechanism } from "./runtime/mechanisms.mjs";
import { registerTileZone, tileToZone } from "./runtime/tile-zone.mjs";
import { registerHiddenInit, registerHidden, requestSearch } from "./runtime/hidden.mjs";
import { registerSearchMerged } from "./runtime/search-merged.mjs";
import { registerHighlight } from "./runtime/highlight.mjs";
import { registerTrapsInit, registerTraps, fireTrap } from "./runtime/traps.mjs";
import { registerFeedback } from "./runtime/feedback.mjs";
import { registerPick } from "./runtime/pick.mjs";
import { registerTheft, registerTheftMenu, requestSteal, npcSteal, visitVictim } from "./runtime/theft.mjs";
import { registerStolenMark } from "./runtime/stolen-mark.mjs";
import { registerNecromancyInit, registerNecromancy, requestAnimate, raisable } from "./runtime/necromancy.mjs";
import { registerDropInit, registerDrop, requestDrop, requestDropCoins, dropEnabled } from "./runtime/drop.mjs";
import { registerDropFx } from "./runtime/drop-fx.mjs";
import { registerThrow } from "./runtime/throw.mjs";
import { registerTradeInit, registerTrade, startTrade } from "./runtime/trade.mjs";
import { registerShopInit, registerShop, configureMerchant, requestDeal, requestRestock, showShop, toggleClosed } from "./runtime/shop.mjs";
import { merchantOf, isMerchant, quote, stockView, convertItemPiles, convertAllItemPiles, memorizeStock, salesLog } from "./adapter/shop.mjs";
import { listRoutes } from "./runtime/router.mjs";
import { lazyTestApi } from "./runtime/test-loader.mjs";
import { lootView, corpseToken } from "./adapter/dnd5e.mjs";
import { corpseSource, containerSource, pocketSource, merchantSource } from "./adapter/sources.mjs";
import { createGenericTables } from "./adapter/treasure.mjs";

const doc = token => token?.document ?? token;
/** L'acteur d'un token, d'un document de token ou d'un acteur. */
const actorOf = thing => { const d = doc(thing); return (d instanceof Actor) ? d : (d?.actor ?? null); };

// 2026-10-28 : la taille des objets posés s'inscrit dès le chargement du script, avant le `init` des autres modules, pour passer
// la première dans `refreshTile` / `refreshToken` : un voisin qui relève l'échelle de l'image à ce moment-là (la perspective de
// DAS · Shadows & Ambience) multiplie alors la taille réduite au lieu de l'écraser.
Hooks.once("init", () => {
  if ( !legacyWorld() ) return;
  registerObjectSize();
  registerPileFrame();
  registerSettings();
  registerSettingsWindow();
  registerOperations();
  registerTake();
  registerObjectInteractions();
  registerShareInit();
  registerGiveInit();
  registerDepositInit();
  registerRewardsInit();
  registerEndLootInit();
  registerTreasure();
  registerContainersInit();
  registerZonesInit();
  registerMechanismsInit();
  registerHiddenInit();
  registerTrapsInit();
  registerTheft();
  registerNecromancyInit();
  registerDropInit();
  registerTradeInit();
  registerShopInit((source, looter) => openSource(source, looter));
});

// After dnd5e has built its status list (`i18nInit`).
Hooks.once("setup", () => { if ( legacyWorld() ) registerLootMarkInit(); });

Hooks.once("ready", () => {
  if ( !legacyWorld(true) ) {
    if ( game.user.isGM ) ui.notifications.warn(game.i18n.localize("DLO.Legacy.Standby"));
    return;
  }
  // Active GM: gestures cut short by a reload (a trade, a deal, a corpse being raised) are told to the GMs.
  if ( game.users.activeGM?.isSelf ) reportInterrupted().catch(err => log.warn("operation journal:", err.message));
  registerWindows();
  registerCorpses();
  registerContainers();
  registerPointer();
  registerTileZone();
  registerHidden();
  registerSearchMerged();
  registerTraps();
  registerFeedback();
  registerPick();
  registerHighlight();
  registerLootMark();
  registerStolenMark();
  registerNecromancy();
  registerDrop();
  registerDropFx();
  registerThrow();
  registerTrade();
  registerTheftMenu(visitSource);
  registerShop({ open: openSource, visit: visitSource });
  registerRewards();
  game.modules.get(MODULE_ID).api = {
    objectInteractions,
    /* ---- marchands (SPEC §3.7) ---- */
    /**
     * Ouvre la boutique d'un marchand (son token, ou l'acteur pour une boutique sans token) pour un personnage (token ou
     * acteur) ; sans personnage : l'étal seul (MJ).
     */
    shop: (token, looter=null) => openSource(merchantSource(doc(token)), doc(looter)),
    /** MJ : montrer la boutique aux joueurs connectés (elle s'ouvre chez chacun pour son personnage). */
    showShop: token => showShop(merchantSource(doc(token))),
    /** MJ : les réglages de marchand d'un PNJ (acteur ou token). */
    configureMerchant: actorOrToken => configureMerchant(doc(actorOrToken)?.actor ?? actorOrToken),
    /** MJ : fait d'un PNJ un marchand (ou le modifie) sans fenêtre — `{ enabled, buy, sell, attitude, tables… }`. */
    setMerchant: async (actorOrToken, flag={}) => {
      const actor = doc(actorOrToken)?.actor ?? actorOrToken;
      const first = !actor.getFlag(MODULE_ID, "merchant")?.purse;
      await actor.update({ [`flags.${MODULE_ID}.merchant`]: { enabled: true, ...flag } });
      if ( first ) await memorizeStock(actor);
      return merchantOf(actor);
    },
    isMerchant: actorOrToken => isMerchant(doc(actorOrToken)?.actor ?? actorOrToken),
    merchant: actorOrToken => merchantOf(doc(actorOrToken)?.actor ?? actorOrToken),
    /** L'étal tel qu'un personnage le voit, et le devis d'un panier `{ buy: [{ id, quantity }], sell: […] }`. */
    stock: (token, looter=null) => stockView(actorOf(token), actorOf(looter), { gm: game.user.isGM }),
    quote: (token, looter, cart) => quote(actorOf(token), doc(token), actorOf(looter), cart),
    /** Conclure un troc sans fenêtre (tests) : le MJ refait le devis et exécute. */
    deal: (token, looter, cart) => requestDeal(merchantSource(doc(token)), doc(looter), cart),
    /**
     * GM: restock — `mode` "full" (default: drawn and bought items leave, fixed stock and till back to their reference, tables drawn),
     * "add" (tables drawn on top) or "tables" (only the drawn items renewed). Locked items are left alone. Also: note the present stock
     * as the reference.
     */
    restock: (token, mode="full") => requestRestock(merchantSource(doc(token)), mode),
    /** GM: open or close a shop (returns whether it is now closed). */
    toggleShop: actorOrToken => toggleClosed(doc(actorOrToken)?.actor ?? actorOrToken),
    /** The merchant's sales and theft log (oldest first). */
    salesLog: actorOrToken => salesLog(doc(actorOrToken)?.actor ?? actorOrToken),
    memorizeStock: actorOrToken => memorizeStock(doc(actorOrToken)?.actor ?? actorOrToken),
    /** MJ : reprendre un marchand d'Item Piles (ses drapeaux restent en place). */
    convertItemPiles: actorOrToken => convertItemPiles(doc(actorOrToken)?.actor ?? actorOrToken),
    /** MJ : reprendre tous les marchands d'Item Piles du monde ; rend un bilan par marchand. `{ force: true }` : refaire. */
    convertAllItemPiles: options => (game.user.isGM ? convertAllItemPiles(options) : null),
    /** Poser au sol sans glisser : un objet du personnage, un point de la scène, une quantité (toute la pile sinon). */
    drop: (item, point, quantity) => requestDrop(item, point, quantity),
    /**
     * Give an item and / or coins of a character to another one, token to token: `{ item: id, quantity, coins: { gp: 5 } }`.
     * At the table: drag the item onto the other token. Resolves to what moved, null when refused.
     */
    give: (giver, receiver, what={}) => requestGive(doc(giver), doc(receiver), what),
    /** Drop coins of a character (actor or token) on the ground at a point of the viewed scene: `{ gp: 5, sp: 2 }`. */
    dropCoins: (actorOrToken, point, coins) => requestDropCoins(actorOf(actorOrToken), point, coins),
    /** Ouvrir un échange entre son personnage et un autre PJ (acteurs, ou tokens). Aussi : « Échanger » au clic droit. */
    trade: (from, to) => startTrade(from?.actor ?? from, to?.actor ?? to),
    /** Le geste « glisser un objet sur la carte » est-il actif (réglage `dropMode`) ? */
    dropEnabled: () => dropEnabled(),
    /**
     * Relever un cadavre d'humanoïde (Petit ou Moyen) : kind "skeleton" ou "zombie", caster = token du lanceur
     * (propriétaire du mort-vivant ; un joueur doit le posséder et être à 10 ft). `spell` ("animate-dead", "finger-of-death") :
     * les règles de ce sort (portée, taille). Lancer le sort sur le cadavre fait la même chose (moteur, SPEC §3.4).
     */
    animate: (corpse, { kind, caster=null, spell=null }={}) => requestAnimate(doc(corpse), { kind, caster: doc(caster), spell }),
    raisable: (token, spell=null) => raisable(doc(token), spell),
    /** Ouvre les poches d'un PNJ vivant (vol à la tire). */
    openPockets: (token, thief) => openSource(pocketSource(doc(token)), doc(thief)),
    /** Tenter un vol sans fenêtre (tests) : un id d'objet, ou "coins" pour la bourse. */
    steal: (token, thief, itemId) => requestSteal(pocketSource(doc(token)), doc(thief), itemId),
    /**
     * MJ (0.21.0, issue #5) : un PNJ (token) tente de voler un personnage (token) — jet caché d'Escamotage contre sa Perception passive.
     * `itemId` : id d'un objet du personnage, "coins" (une poignée de la bourse) ou "random" (défaut). `options` : `{ allowCombat, total }`
     * (un module voisin qui joue un PNJ voleur en combat, un jet déjà fait). Rend `{ ok, itemId, dc, total, what }` ; `ok: null` = refusé.
     */
    npcSteal: (thief, victim, itemId="random", options={}) => npcSteal({ thief: doc(thief), victim: doc(victim), itemId, ...options }),
    /** MJ : ouvrir les poches d'un personnage pour un PNJ voleur (le PNJ y va d'abord s'il est trop loin). */
    openVictimPockets: (victim, thief) => (game.user.isGM ? visitVictim(doc(victim), doc(thief)) : null),
    /** Objet volé ? Renvoie le drapeau { from, fromUuid, place, time } ou null. */
    stolen: item => item?.getFlag(MODULE_ID, "stolen") ?? null,
    /** Mettre un PNJ sur ses gardes (jet de Perception au lieu de la passive), ou l'en retirer. */
    setAlert: (actorOrToken, alert=true) => {
      const actor = actorOrToken?.actor ?? actorOrToken;
      return alert ? actor.setFlag(MODULE_ID, "alert", true) : actor.unsetFlag(MODULE_ID, "alert");
    },
    /** Ouvre la fenêtre de fouille d'un token mort (TokenDocument ou Token). */
    open: (token, looter) => openLoot(doc(token), doc(looter)),
    /** MJ : faire partir un piège (comportement « DAS · Piège ») maintenant, comme si quelqu'un y entrait. */
    fireTrap: behavior => (game.user.isGM ? fireTrap(behavior) : null),
    /** « Fouiller les environs » pour ce personnage (token) : jet caché, le joueur n'apprend que ce qu'il trouve (SPEC §3.12). */
    search: token => requestSearch(doc(token)),
    /** Se servir d'une zone « DAS · … » (macro, scène, document) comme par un clic, pour un personnage (token) ou personne. */
    useZone: (behavior, looter=null) => runZone(behavior, doc(looter)),
    /**
     * Actionner une région (étape 13) comme d'un clic, pour un personnage (token) : ses « DAS · Mécanisme » réglés pour le clic et les
     * pièges dont elle est le déclencheur au clic (un levier piégé). Un piège repéré demande d'abord.
     */
    actuate: (region, looter=null) => actuate(region?.region ?? region, doc(looter)),
    /** MJ : remettre un mécanisme dans sa première position, sans faire ses actions. */
    resetMechanism: behavior => (game.user.isGM ? resetMechanism(behavior) : null),
    /** MJ : créer une zone de la forme d'une tuile — `{ kind: "container"|"macro"|"scene"|"document", name, system }`. */
    tileToZone: (tile, options) => tileToZone(doc(tile), { openSheet: false, ...options }),
    /**
     * Players' deposit (2026-12-06): put an item and / or coins of a character (token) into a container (its region behavior):
     * `{ item: id, quantity, coins: { gp: 5 } }`. At the table: drag the item onto the open search window, or onto the container
     * on the map. Resolves to what went in, null when refused. Needs the world setting `playerDeposit` (and, in « marked » mode,
     * the container's « Players' deposit » box) for a player.
     */
    deposit: (behavior, depositor, what={}) => requestDeposit(containerSource(behavior), doc(depositor), what),
    /** Does this container (region behavior) take deposits from this client's user? */
    acceptsDeposit: behavior => acceptsDeposit(containerSource(behavior)),
    /** Ouvre un conteneur (le comportement de région « Conteneur »). */
    openContainer: (behavior, looter) => openSource(containerSource(behavior), doc(looter)),
    /** Ce qu'un token mort ou un coffre (acteur) porte, tel que la fenêtre le montre. */
    view: tokenOrActor => lootView(doc(tokenOrActor)?.actor ?? tokenOrActor),
    isCorpse: token => corpseToken(doc(token)),
    /**
     * Share the coins of a corpse (token) or a container (behavior) between the party's characters, for a character (token;
     * a GM may give none). Resolves to `{ each, left, bonus, names }`, or null when refused.
     */
    shareCoins: (thing, looter=null) => {
      const d = doc(thing);
      return requestShareCoins((d?.documentName === "Token") ? corpseSource(d) : containerSource(d), doc(looter));
    },
    /** Prendre sans fenêtre (tests) : { itemIds, coins }. */
    take: (corpse, looter, what) => requestTake(corpseSource(doc(corpse)), doc(looter), what),
    takeFromContainer: (behavior, looter, what) => requestTake(containerSource(behavior), doc(looter), what),
    /** Déverrouiller : "key", "pick" (test d'outils de voleur du joueur), "gm". */
    unlock: (behavior, looter, method) => requestUnlock(containerSource(behavior), doc(looter), method),
    /** Tirer le trésor d'un cadavre, ou préparer un conteneur, maintenant (sinon à la première ouverture). */
    roll: token => ensureRolled(doc(token)),
    prepareContainer: behavior => ensureContainer(behavior),
    /** MJ : créer dans le monde les tables génériques de conteneurs (coffre, tonneau, caisse…), sans doublon. */
    createTables: () => createGenericTables(),
    /**
     * Donner à un PNJ sa propre table de butin, tirée en plus de son trésor (UUID d'une RollTable ; null pour l'ôter).
     * Résultats : objet lié, lien @UUID d'objet dans le texte (tables d'objets magiques du DMG), sinon objet « butin ».
     */
    setTable: (actorOrToken, uuid) => {
      const actor = actorOrToken?.actor ?? actorOrToken;
      return uuid ? actor.setFlag(MODULE_ID, "table", uuid) : actor.unsetFlag(MODULE_ID, "table");
    },
    /**
     * Lot 2 — XP rewards: `open(id?)` (GM: the « Rewards » window), `records()`, `record(id)`, `preview(id)`, `award(id, { force })`,
     * `recordCombat(combat)`, `update(id, changes)`, `create()`, `remove(id)`, `count(token)`, `enabled()`.
     */
    rewards: rewardsApi,
    /**
     * Lot 3 — end-of-combat loot: `distribute(recordId, { mode, keepSpecial })` (GM), `heldBy(token)`, `enabled()`. The loot part
     * of a record is `record.loot` (see `rewards.records()`).
     */
    endLoot: endLootApi,
    routes: listRoutes,
    /** Test functions for the MCP connector (`call-module-api`, test world only): stand-ins that load runtime/testing.mjs on the first call (runtime/test-loader.mjs). */
    mcp: lazyTestApi
  };
});
