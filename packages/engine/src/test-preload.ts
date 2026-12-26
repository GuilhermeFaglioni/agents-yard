// Preload do `bun test` (bunfig.toml). Spec docs/specs/estabilidade/02-banco-de-teste-rapido.md, R4: monta o
// banco modelo migrado antes do primeiro teste, fora do limite de 5 s de cada teste.
import { warmTestDb } from '@agents-yard/db/testing';

await warmTestDb();
