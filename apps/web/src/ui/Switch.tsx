import { useId } from 'react';

/** Interruptor acessível (role=switch). `labelledBy` permite um rótulo externo. */
export function Switch({
  checked,
  onChange,
  label,
  labelledBy,
  disabled,
  autoFocus,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  labelledBy?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <button
      id={id}
      type="button"
      role="switch"
      className="ay-switch"
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      disabled={disabled}
      // biome-ignore lint/a11y/noAutofocus: foco deliberado quando o interruptor aparece por ação do usuário
      autoFocus={autoFocus}
      onClick={() => onChange(!checked)}
    />
  );
}
