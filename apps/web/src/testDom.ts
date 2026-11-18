import { GlobalRegistrator } from '@happy-dom/global-registrator';

/**
 * DOM global para os testes que o importam (importe ANTES do React Testing Library).
 * Fica registrado até o fim do processo: o `bun test` roda todos os arquivos no mesmo processo e o módulo
 * só é avaliado uma vez, então desregistrar ao fim de um arquivo deixaria os seguintes sem `document`.
 */
if (!GlobalRegistrator.isRegistered)
  GlobalRegistrator.register({ url: 'http://localhost/' });
