import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { type AvatarConfig, defaultAvatarConfig } from '@agents-yard/ui';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AvatarBuilder, AvatarPreview } from './AvatarBuilder';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);
const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;
const wrap = (el: React.ReactElement) => (
  <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
);
const base = (over: Partial<AvatarConfig> = {}): AvatarConfig => ({
  ...defaultAvatarConfig('seed'),
  hair: 'curto',
  ...over,
});

describe('R3: builder de avatar', () => {
  it('escolher um chip altera só aquela opção da config', () => {
    const onChange = mock((_: AvatarConfig) => {});
    const v = base();
    render(wrap(<AvatarBuilder value={v} seed="seed" onChange={onChange} />));
    fireEvent.click(screen.getByRole('button', { name: T('avatarOpt_longo') }));
    expect(onChange).toHaveBeenCalledWith({ ...v, hair: 'longo' });
  });
  it('amostras de cor: pele, cabelo, roupa e fundo, com aria-pressed na escolhida', () => {
    const onChange = mock((_: AvatarConfig) => {});
    const v = base({ skin: 1 });
    render(wrap(<AvatarBuilder value={v} seed="seed" onChange={onChange} />));
    const skin = screen.getByRole('button', {
      name: T('avatarColorN', { title: T('avatarSkin'), n: 3 }),
    });
    expect(
      screen
        .getByRole('button', {
          name: T('avatarColorN', { title: T('avatarSkin'), n: 2 }),
        })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(skin);
    expect(onChange).toHaveBeenCalledWith({ ...v, skin: 2 });
  });
  it('careca desabilita a cor do cabelo', () => {
    render(
      wrap(
        <AvatarBuilder
          value={base({ hair: 'careca' })}
          seed="seed"
          onChange={() => {}}
        />,
      ),
    );
    const sw = screen.getByRole('button', {
      name: T('avatarColorN', { title: T('avatarHairColor'), n: 1 }),
    }) as HTMLButtonElement;
    expect(sw.disabled).toBe(true);
  });
  it('crachá liga e desliga', () => {
    const onChange = mock((_: AvatarConfig) => {});
    const v = base({ badge: 1 });
    render(wrap(<AvatarBuilder value={v} seed="seed" onChange={onChange} />));
    fireEvent.click(screen.getByRole('switch', { name: T('avatarBadge') }));
    expect(onChange).toHaveBeenCalledWith({ ...v, badge: 0 });
  });
  it('Restaurar volta ao padrão do seed; Surpreenda-me sorteia uma config válida', () => {
    const onChange = mock((_: AvatarConfig) => {});
    render(
      wrap(
        <AvatarBuilder
          value={base({ hair: 'longo' })}
          seed="seed"
          onChange={onChange}
          rand={() => 0}
        />,
      ),
    );
    fireEvent.click(screen.getByText(T('avatarReset')));
    expect(onChange).toHaveBeenLastCalledWith(defaultAvatarConfig('seed'));
    fireEvent.click(screen.getByText(T('avatarSurprise')));
    expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({
      skin: 0,
      hair: 'curto',
    });
  });
});

describe('prévia dos estados', () => {
  it('troca o estado da prévia (parado → trabalhando)', () => {
    render(
      wrap(<AvatarPreview config={base()} seed="s" name="Ana" handle="ana" />),
    );
    const idle = screen.getByRole('button', { name: T('agentStateIdle') });
    expect(idle.getAttribute('aria-pressed')).toBe('true');
    const run = screen.getByRole('button', { name: T('agentStateRunning') });
    fireEvent.click(run);
    expect(run.getAttribute('aria-pressed')).toBe('true');
    expect(idle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('@ana')).toBeTruthy();
  });
});
