/** Compatibility surface for integrations using Loot 0.28. All accounting and authority live in Core. */
import { engineObjectInteractions } from "../adapter/engine.mjs";

// Preserve null on an unavailable service, including when the outcome cannot be determined.
export const objectInteractions = Object.freeze({
  preview: async token => engineObjectInteractions()?.preview?.(token) ?? null,
  spend: async token => engineObjectInteractions()?.spend?.(token) ?? null,
  reset: async token => engineObjectInteractions()?.reset?.(token) ?? null
});
