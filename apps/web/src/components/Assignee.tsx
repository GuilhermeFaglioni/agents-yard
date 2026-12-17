import { AgentAvatar } from '@agents-yard/ui';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { TaskAssignee } from '../chat/types';
import { PersonAvatar } from './PersonAvatar';

/** Cor de linha do time (1 a 6, DESIGN.md: "Linhas de time"), estável pelo id. */
export function teamLine(seed: string): number {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return (h % 6) + 1;
}

/** Avatar de time = quadrado arredondado com o anel na cor de linha do time e a inicial do nome. */
export function TeamAvatar({
  id,
  name,
  size = 24,
}: {
  id: string;
  name: string;
  size?: number;
}) {
  return (
    <span
      className="ay-teamav"
      role="img"
      aria-label={name}
      data-line={teamLine(id)}
      style={
        {
          '--s': `${size}px`,
        } as React.CSSProperties
      }
    >
      {name
        .trim()
        .replace(/^time\s+/i, '')
        .charAt(0)
        .toUpperCase() ||
        name.trim().charAt(0).toUpperCase() ||
        '?'}
    </span>
  );
}

/** Responsável da tarefa: agente (`AgentAvatar`), time (quadrado) ou pessoa (círculo). */
export function AssigneeAvatar({
  assignee,
  size = 24,
}: {
  assignee: TaskAssignee;
  size?: number;
}) {
  if (assignee.kind === 'agent')
    return (
      <AgentAvatar
        config={avatarConfig(assignee.avatar)}
        seed={assignee.id}
        state="idle"
        size={size}
        label={assignee.name}
      />
    );
  if (assignee.kind === 'team')
    return <TeamAvatar id={assignee.id} name={assignee.name} size={size} />;
  return <PersonAvatar id={assignee.id} name={assignee.name} small />;
}

/** "Time", "Pessoa" ou o @handle do agente: o papel de quem responde pela tarefa. */
export function useAssigneeKindLabel() {
  const { t } = useTranslation();
  return (a: TaskAssignee) =>
    a.kind === 'agent'
      ? `@${a.handle}`
      : a.kind === 'team'
        ? t('assigneeTeam')
        : t('assigneePerson');
}
