import i18n from 'i18next';

void i18n.init({
  lng: 'pt-BR',
  fallbackLng: 'pt-BR',
  supportedLngs: ['pt-BR', 'en-US'],
  resources: {
    'pt-BR': {
      translation: {
        title: 'Agents Yard',
        health: 'Status do servidor',
        loading: 'Carregando…',
        login: 'Entrar',
        email: 'E-mail',
        password: 'Senha',
        submit: 'Entrar',
      },
    },
    'en-US': {
      translation: {
        title: 'Agents Yard',
        health: 'Server status',
        loading: 'Loading…',
        login: 'Sign in',
        email: 'Email',
        password: 'Password',
        submit: 'Sign in',
      },
    },
  },
});
export default i18n;
