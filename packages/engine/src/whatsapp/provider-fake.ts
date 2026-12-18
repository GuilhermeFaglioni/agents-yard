import type { WhatsappConnectionState, WhatsappProvider } from './types';

/** Provedor em memória para testes e para o modo demo. Nunca toca a rede. */
export function createFakeWhatsappProvider() {
  const instances = new Map<
    string,
    { webhookUrl: string; state: WhatsappConnectionState }
  >();
  const require = (name: string) => {
    const instance = instances.get(name);
    if (!instance) throw new Error(`Unknown fake instance ${name}`);
    return instance;
  };
  const provider: WhatsappProvider & {
    instances: typeof instances;
    setState(name: string, state: WhatsappConnectionState): void;
  } = {
    name: 'fake',
    instances,
    setState(name, state) {
      require(name).state = state;
    },
    async createInstance({ instanceName, webhookUrl }) {
      instances.set(instanceName, { webhookUrl, state: 'connecting' });
    },
    async connect(instanceName) {
      const instance = require(instanceName);
      if (instance.state === 'connected') return { connected: true };
      instance.state = 'connecting';
      // PNG 1x1 transparente: a tela mostra um QR de mentira, nada pareia.
      return {
        connected: false,
        qr: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        pairingCode: 'FAKE-0000',
      };
    },
    async status(instanceName) {
      return require(instanceName).state;
    },
    async logout(instanceName) {
      require(instanceName).state = 'disconnected';
    },
    async remove(instanceName) {
      instances.delete(instanceName);
    },
  };
  return provider;
}
