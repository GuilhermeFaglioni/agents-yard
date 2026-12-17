/**
 * Service worker da PWA (spec passo-12/16). Compilado pelo `vite-plugin-pwa` (`injectManifest`), que troca
 * `self.__WB_MANIFEST` pela lista do precache. Toda a lógica está em `src/sw/` (testada com bun test).
 */
import type { PrecacheEntry } from './sw/cache';
import { registerServiceWorker, type SwScope } from './sw/handlers';

declare const self: SwScope & { __WB_MANIFEST: PrecacheEntry[] };

registerServiceWorker(self, { entries: self.__WB_MANIFEST });
