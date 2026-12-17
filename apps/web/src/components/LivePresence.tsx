import {
  Brain,
  Circle,
  Clock,
  Keyboard,
  LifeBuoy,
  type LucideIcon,
  MessageCircleQuestion,
  Moon,
  ShieldAlert,
  Users,
  Wrench,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  type HelpTarget,
  type Live,
  type LiveState,
  liveDot,
  liveLabel,
} from '../chat/liveState';
import { Button } from '../ui/Button';

const ICON: Record<LiveState, LucideIcon> = {
  idle: Circle,
  queued: Clock,
  thinking: Brain,
  typing: Keyboard,
  tool: Wrench,
  approval: ShieldAlert,
  question: MessageCircleQuestion,
  agents: Users,
  blocked: LifeBuoy,
  offline: Moon,
};

/** GUI-24: rótulo do estado vivo com ícone (não depende só de cor). */
export function LiveLabel({ live }: { live: Live }) {
  const { t } = useTranslation();
  const Icon = ICON[live.state];
  return (
    <span className={`ay-live-lbl ${liveDot(live)}`} data-live={live.state}>
      <Icon size={13} aria-hidden="true" />
      {liveLabel(t, live)}
    </span>
  );
}

/** GUI-24 R7: botão que leva ao pedido de ajuda de um agente bloqueado. */
export function LiveHelpButton({
  live,
  onOpen,
  className,
}: {
  live: Live;
  onOpen: (help: HelpTarget) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const help = live.help;
  if (live.state !== 'blocked' || !help) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      className={className}
      onClick={() => onOpen(help)}
    >
      <LifeBuoy size={14} aria-hidden="true" /> {t('liveOpenHelp')}
    </Button>
  );
}
