import { createAgent, test, uid } from '../helpers';

test('A2: assistente de 3 etapas cria o agente e ele aparece na lista lateral', async ({
  signedIn,
}) => {
  const id = uid();
  await createAgent(signedIn, `Robo ${id}`, `robo${id}`);
});
