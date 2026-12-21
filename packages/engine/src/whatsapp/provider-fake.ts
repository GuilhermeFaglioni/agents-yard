import {
  type WhatsappConnectionState,
  type WhatsappProvider,
  WhatsappProviderError,
} from './types';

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
  const sent: {
    instanceName: string;
    jid: string;
    text: string;
    delayMs: number | undefined;
    id: string;
  }[] = [];
  const reads: { instanceName: string; jid: string; ids: string[] }[] = [];
  let failNextSend = false;
  const provider: WhatsappProvider & {
    instances: typeof instances;
    sent: typeof sent;
    reads: typeof reads;
    setState(name: string, state: WhatsappConnectionState): void;
    failNextSend(): void;
  } = {
    name: 'fake',
    instances,
    sent,
    reads,
    failNextSend() {
      failNextSend = true;
    },
    async sendText(instanceName, { jid, text, delayMs }) {
      if (require(instanceName).state !== 'connected')
        throw new WhatsappProviderError('Fake instance is not connected', 409);
      if (failNextSend) {
        failNextSend = false;
        throw new WhatsappProviderError('Fake send failed', 500);
      }
      const id = `FAKE${String(sent.length + 1).padStart(6, '0')}`;
      sent.push({ instanceName, jid, text, delayMs, id });
      return { id };
    },
    async markRead(instanceName, { jid, ids }) {
      require(instanceName);
      reads.push({ instanceName, jid, ids });
    },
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
