/** Ponto de entrada para adaptadores de provedores futuros. */
export const providersPackage = 'agents-yard-providers';
export {
  createHashEmbedder,
  createOpenAICompatibleEmbedder,
  EMBEDDING_DIMENSIONS,
  type Embedder,
  embedderFromEnv,
  normalizeForEmbedding,
} from './embeddings';
