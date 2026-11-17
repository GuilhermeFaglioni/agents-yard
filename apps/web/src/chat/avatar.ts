import { parseAvatarConfig } from '@agents-yard/ui';

/** Configuração do avatar do agente; dado ausente ou inválido cai no padrão do seed. */
export function avatarConfig(raw: unknown) {
  if (raw == null) return null;
  try {
    return parseAvatarConfig(raw);
  } catch {
    return null;
  }
}
