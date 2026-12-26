/**
 * Reverse-DNS extension id.
 *
 * This exact string appears in dicex's TRUSTED_ROLL_TARGET_SOURCES
 * (src/plugin/dicePlusProtocol.ts). Only requests whose `source` is on that
 * allowlist may produce a visible roll. Renaming this silently makes every
 * player's initiative roll private, with no error anywhere.
 */
export const EXTENSION_ID = "com.abottchen.obr-forge-helper";

/** Per-token initiative bonus overrides live in room metadata under this prefix. */
export const OVERRIDE_KEY_PREFIX = `${EXTENSION_ID}/v1/bonus/`;

/** Popover -> background: request one or more rolls. */
export const INTERNAL_ROLL_CHANNEL = `${EXTENSION_ID}/internal-roll`;
/** Background -> popover: per-combatant progress, rendered only if the popover is open. */
export const INTERNAL_STATUS_CHANNEL = `${EXTENSION_ID}/internal-status`;

/** Popover -> background: "Roll all unrolled" was clicked, so a battle starts. */
export const INTERNAL_BATTLE_START_CHANNEL = `${EXTENSION_ID}/internal-battle-start`;
/** Background -> popover: a battle was opened or closed; reread the summary. */
export const INTERNAL_BATTLE_CHANGED_CHANNEL = `${EXTENSION_ID}/internal-battle-changed`;

/** dicex echoes our `source` as the prefix of both response channels. */
export const ROLL_RESULT_CHANNEL = `${EXTENSION_ID}/roll-result`;
export const ROLL_ERROR_CHANNEL = `${EXTENSION_ID}/roll-error`;
export const DICE_PLUS_ROLL_REQUEST_CHANNEL = "dice-plus/roll-request";

export const FORGE = "com.battle-system.forge/";
export const F_ON_LIST = `${FORGE}on-list`;
export const F_INIT = `${FORGE}init`;
export const F_NAME = `${FORGE}name`;
/** Dexterity score. String on some tokens, number on others. */
export const F_DEX = `${FORGE}Z018`;
/** Current HP. Usually a string ("23"). Forge's default current-HP attribute. */
export const F_HP = `${FORGE}Z005`;
/** Forge's party flag. A GM-owned ally in the party is never auto-removed. */
export const F_IN_PARTY = `${FORGE}in-party`;

/**
 * dicex runs a 2s handshake and then a full 3D physics animation, so the
 * budget must be generous. It is also the only backstop: a request dicex
 * rejects produces no reply at all.
 */
export const ROLL_TIMEOUT_MS = 20000;

/**
 * ScorpioTHK plays in a private browser session, so OBR gives him a new
 * player id every time he joins and his token stays owned by the dead one.
 * The GM's background page hands tokens with this unit name back to him
 * (see reclaim.ts). Other players keep stable ids and need nothing.
 */
export const RECLAIM = { player: "ScorpioTHK", unit: "Urida" } as const;
