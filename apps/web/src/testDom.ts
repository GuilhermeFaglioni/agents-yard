import { afterAll } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

/** DOM global só durante o arquivo de teste que importa isto (importe ANTES do React Testing Library). */
if (!GlobalRegistrator.isRegistered)
  GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});
