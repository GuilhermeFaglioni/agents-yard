/** Conta da pessoa: primeiro acesso, senha nova e troca de senha (spec passo-15/05). */
export type NewAccount = {
  code: string;
  name: string;
  email: string;
  password: string;
  timezone?: string;
};
const SETUP_ERRORS = [
  'invalid_code',
  'already_done',
  'invalid',
  'runner_token_missing',
] as const;
export type SetupResult = 'ok' | (typeof SETUP_ERRORS)[number] | 'error';
export type AccountApi = {
  setupPending: () => Promise<boolean>;
  createAccount: (input: NewAccount) => Promise<SetupResult>;
  resetPassword: (
    code: string,
    password: string,
  ) => Promise<'ok' | 'expired' | 'invalid' | 'error'>;
  changePassword: (
    current: string,
    next: string,
  ) => Promise<'ok' | 'wrong' | 'invalid' | 'error'>;
};

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function createAccountApi(
  request: Fetch = (url, init) => fetch(url, init),
): AccountApi {
  /** `null` = deu certo; senão, o código do erro (`''` quando não há). */
  const post = async (url: string, body: unknown): Promise<string | null> => {
    try {
      const response = await request(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response.ok) return null;
      const data = (await response.json().catch(() => ({}))) as {
        code?: string;
        error?: { code?: string };
      };
      return data.error?.code ?? data.code ?? '';
    } catch {
      return '';
    }
  };
  return {
    async setupPending() {
      const response = await request('/api/setup', { cache: 'no-store' });
      if (!response.ok) return false;
      return (
        ((await response.json()) as { pending?: unknown }).pending === true
      );
    },
    async createAccount(input) {
      const code = await post('/api/setup', input);
      if (code === null) return 'ok';
      return SETUP_ERRORS.find((known) => known === code) ?? 'error';
    },
    async resetPassword(token, newPassword) {
      const code = await post('/api/auth/reset-password', {
        token,
        newPassword,
      });
      if (code === null) return 'ok';
      if (code === 'INVALID_TOKEN') return 'expired';
      return code.startsWith('PASSWORD_TOO_') ? 'invalid' : 'error';
    },
    async changePassword(currentPassword, newPassword) {
      const code = await post('/api/auth/change-password', {
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (code === null) return 'ok';
      if (code === 'INVALID_PASSWORD') return 'wrong';
      return code.startsWith('PASSWORD_TOO_') ? 'invalid' : 'error';
    },
  };
}
