export type SignInResult = 'ok' | 'invalid' | 'error';

/** Falha de rede/exceção vira 'error' em vez de rejeitar (a tela mostra a mensagem e reabilita o botão). */
export async function attemptSignIn(
  signIn: (email: string, password: string) => Promise<boolean>,
  email: string,
  password: string,
): Promise<SignInResult> {
  try {
    return (await signIn(email, password)) ? 'ok' : 'invalid';
  } catch {
    return 'error';
  }
}
