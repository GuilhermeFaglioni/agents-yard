/**
 * Gera um par de chaves VAPID para o Web Push self-host (spec passo-12/16).
 * Uso: `bun run push:vapid` em apps/server; cole as linhas no .env e reinicie o servidor.
 */
import { generateVapidKeys } from './webpush';

const { publicKey, privateKey } = generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:voce@exemplo.com');
