import { isAbsolute, resolve } from 'node:path';
import { type Db, newId, schema } from '@agents-yard/db';
import { createHashEmbedder, type Embedder } from '@agents-yard/providers';
import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { isGoalTool, runAgentGoalTool } from '../agent-goals';
import { getUnreadCount } from '../channels';
import {
  CONVERSATION_MAX_PARTICIPANTS,
  startConversation,
} from '../conversations';
import type { JobQueue, Tx } from '../queue';
import {
  isRecordsTool,
  type RecordsToolName,
  runRecordsTool,
} from '../records';
import {
  classifyRehearsalTool,
  REHEARSAL_NOTICE,
  REHEARSAL_REAL_YARD_TOOLS,
  recordRehearsalWrite,
  rehearsalContextForRun,
  summarizeRehearsalWrite,
} from '../rehearsal';
import { nextRunHeartbeat } from '../run-transition';
import {
  createDesktopSessionTx,
  desktopReady,
  type MachineCapabilities,
  machineForAgent,
  ScreenError,
  type ScreenEvent,
  type Validity,
} from '../screen';
import { RECALL_TOOL_NAME, runRecallTool } from '../semantic';
import {
  approveTask,
  completeTask,
  createTask,
  insertTaskEvent,
  publishTaskChanges,
  rejectTask,
  reportTaskBlocker,
  resumeTask,
  submitTaskReview,
} from '../tasks';
import type { EngineDeps, EngineEvent, StepDTO } from '../types';
import {
  isWhatsappTool,
  orgHasWhatsappAgentAccess,
  orgHasWhatsappConversations,
  runWhatsappTool,
  WHATSAPP_APPROVAL_REASONS,
  WHATSAPP_TOOL_DEFS,
  type WhatsappApprovalRequest,
  type WhatsappToolName,
} from '../whatsapp/agent-tools';
import type { WhatsappSendLimits } from '../whatsapp/policy';
import { searchWhatsappMessages } from '../whatsapp/search';
import {
  isWorkflowDraftTool,
  runWorkflowDraftTool,
  WORKFLOW_DRAFT_TOOL_DEFS,
  type WorkflowDraftToolName,
} from '../workflow-draft-tools';
import { actionHash } from './hash';
import { evaluate, resolvePhysicalPath } from './policy';
import {
  extractHosts,
  textField,
  unmentionedHosts,
  unmentionedWarning,
} from './url-guard';

const DAY = 24 * 60 * 60 * 1000;
const ACTIVE_RUN_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'waiting_agents',
  'waiting_human',
] as const;
type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';
type QuestionStatus = 'pending' | 'answered' | 'expired';
export type ApprovalDTO = {
  id: string;
  runId: string;
  agentId: string;
  channelId: string | null;
  taskId: string | null;
  title: string;
  detail: string;
  /** Ferramenta que pediu a aprovação; `add_rule` traz também `addRule` (R10). */
  toolName: string;
  /** Só em `add_rule`: o texto exato guardado no pedido; a web nunca lê o título para isso. */
  addRule?: { agentId: string; agentName: string; text: string };
  /** Só em confirmações MCP: contexto fixo separado da mensagem externa. */
  mcpElicitation?: {
    serverName: string;
    toolName?: string;
    field?: {
      name: string;
      title?: string;
      description?: string;
      /** Opção enviada ao aprovar; ausente em campo sim/não. */
      value?: 'ALLOW_ONCE';
    };
  };
  status: ApprovalStatus;
  decidedBy: { id: string; name: string } | null;
  expiresAt: string;
  createdAt: string;
  /** Passo 10: só o dono decide aprovações de desktop (`owner`). */
  deciderScope?: 'channel' | 'owner';
  validity?: string | null;
  /** Contexto do pedido (passo 12/03): caminho absoluto da pasta de trabalho; null se relativo ou antigo. */
  directory?: string | null | undefined;
  /** Motivo curto da avaliação da política (`Evaluation.message`). */
  reason?: string | null | undefined;
  risk?: 'low' | 'medium' | 'high' | null | undefined;
};
export type QuestionDTO = {
  id: string;
  runId: string;
  agentId: string;
  channelId: string | null;
  taskId: string | null;
  question: string;
  options: string[];
  status: QuestionStatus;
  answer: string | null;
  answeredBy: { id: string; name: string } | null;
  createdAt: string;
};
export type TurnCtx = {
  orgId: string;
  runId: string;
  agentId: string;
  channelId: string | null;
  triggerMemberId: string | null;
  turnSeq: number;
  mcpServers?: { id: string; name: string }[];
  trustedMcpServers?: { id: string; name: string }[];
  trustedCliCommands?: string[];
  cliCommands?: string[];
  trustedCliPresetKeys?: Record<string, string>;
};
type GatewayEvent =
  | Exclude<EngineEvent, { type: 'run.delta' }>
  | {
      type: 'approval.updated';
      orgId: string;
      channelId: string | null;
      taskId: string | null;
      approval: ApprovalDTO;
    }
  | {
      type: 'question.updated';
      orgId: string;
      channelId: string | null;
      taskId: string | null;
      question: QuestionDTO;
    }
  | { type: 'screen.event'; orgId: string; event: ScreenEvent }
  | { type: 'run.step'; step: StepDTO };

const trustedReadOnlyUtilities = new Set([
  'grep',
  'head',
  'tail',
  'wc',
  'sort',
  'uniq',
  'cut',
  'jq',
  'ls',
  'cat',
  'echo',
]);

const safeUtilityFlags: Record<string, Set<string>> = {
  grep: new Set([
    '-i',
    '-n',
    '-v',
    '-w',
    '-x',
    '-E',
    '-F',
    '-G',
    '-e',
    '-m',
    '-A',
    '-B',
    '-C',
    '--ignore-case',
    '--line-number',
    '--invert-match',
    '--word-regexp',
    '--extended-regexp',
    '--fixed-strings',
    '--basic-regexp',
    '--regexp',
    '--max-count',
    '--after-context',
    '--before-context',
    '--context',
  ]),
  head: new Set(['-n', '-c', '--lines', '--bytes']),
  tail: new Set(['-n', '-c', '--lines', '--bytes']),
  wc: new Set([
    '-c',
    '-l',
    '-w',
    '-m',
    '-L',
    '--bytes',
    '--chars',
    '--lines',
    '--words',
    '--max-line-length',
  ]),
  cut: new Set([
    '-b',
    '-c',
    '-f',
    '-d',
    '-s',
    '--bytes',
    '--characters',
    '--fields',
    '--delimiter',
    '--only-delimited',
  ]),
  sort: new Set([
    '-b',
    '-d',
    '-f',
    '-g',
    '-i',
    '-M',
    '-n',
    '-r',
    '-R',
    '-u',
    '-V',
    '-h',
    '--ignore-leading-blanks',
    '--dictionary-order',
    '--ignore-case',
    '--general-numeric-sort',
    '--ignore-nonprinting',
    '--month-sort',
    '--numeric-sort',
    '--reverse',
    '--random-sort',
    '--unique',
    '--version-sort',
    '--human-numeric-sort',
  ]),
  uniq: new Set([
    '-c',
    '-d',
    '-D',
    '-f',
    '-i',
    '-s',
    '-u',
    '-w',
    '--count',
    '--repeated',
    '--all-repeated',
    '--ignore-case',
    '--unique',
    '--skip-fields',
    '--skip-chars',
    '--check-chars',
  ]),
  jq: new Set([
    '-c',
    '-r',
    '-R',
    '-s',
    '-n',
    '-e',
    '-M',
    '-S',
    '-C',
    '--compact-output',
    '--raw-output',
    '--raw-input',
    '--slurp',
    '--null-input',
    '--exit-status',
    '--monochrome-output',
    '--sort-keys',
    '--color-output',
  ]),
  ls: new Set([
    '-a',
    '-A',
    '-l',
    '-h',
    '-1',
    '-R',
    '-t',
    '-r',
    '-S',
    '-d',
    '--all',
    '--almost-all',
    '--long',
    '--human-readable',
    '--directory',
    '--reverse',
    '--sort=time',
    '--sort=size',
  ]),
  cat: new Set([
    '-n',
    '-b',
    '-s',
    '-A',
    '-E',
    '-T',
    '-v',
    '--number',
    '--number-nonblank',
    '--squeeze-blank',
    '--show-all',
    '--show-ends',
    '--show-tabs',
    '--show-nonprinting',
  ]),
  echo: new Set(['-n', '-e', '-E']),
};

const optionValueFlags: Record<string, Set<string>> = {
  grep: new Set([
    '-e',
    '-m',
    '-A',
    '-B',
    '-C',
    '--regexp',
    '--max-count',
    '--after-context',
    '--before-context',
    '--context',
  ]),
  head: new Set(['-n', '-c', '--lines', '--bytes']),
  tail: new Set(['-n', '-c', '--lines', '--bytes']),
  cut: new Set([
    '-b',
    '-c',
    '-f',
    '-d',
    '--bytes',
    '--characters',
    '--fields',
    '--delimiter',
  ]),
  uniq: new Set([
    '-f',
    '-s',
    '-w',
    '--skip-fields',
    '--skip-chars',
    '--check-chars',
  ]),
};

/** Accepts only shell syntax that cannot expand or invoke another command. */
function trustedCommandSegments(
  command: string,
): Array<{ words: string[]; operator: string | null }> | null {
  if (/\0|[^\S \t]|\$|`/.test(command)) return null;
  const segments: Array<{ words: string[]; operator: string | null }> = [];
  let nextOperator: string | null = null;
  let words: string[] = [];
  let word = '';
  let started = false;
  let quote: "'" | '"' | null = null;
  const flushWord = () => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  const flushSegment = () => {
    flushWord();
    if (!words.length) return false;
    segments.push({ words, operator: nextOperator });
    nextOperator = null;
    words = [];
    return true;
  };
  const redirectionEndsHere = (end: number) =>
    end === command.length ||
    /[ \t]/.test(command[end] ?? '') ||
    ['&&', '||', ';', '|'].some((op) => command.startsWith(op, end));
  for (let i = 0; i < command.length; i++) {
    const char = command[i] ?? '';
    if (quote) {
      if (char === quote) quote = null;
      else if (char === '\\' && quote === '"') {
        const next = command[++i];
        if (next !== '"' && next !== '\\') return null;
        word += next;
      } else word += char;
      started = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (/[ \t]/.test(char)) {
      flushWord();
      continue;
    }
    if (
      !started &&
      command.startsWith('2>&1', i) &&
      redirectionEndsHere(i + '2>&1'.length)
    ) {
      flushWord();
      i += 3;
      continue;
    }
    if (
      !started &&
      command.startsWith('2>/dev/null', i) &&
      redirectionEndsHere(i + '2>/dev/null'.length)
    ) {
      flushWord();
      i += '2>/dev/null'.length - 1;
      continue;
    }
    if (
      !started &&
      command.startsWith('>/dev/null', i) &&
      redirectionEndsHere(i + '>/dev/null'.length)
    ) {
      flushWord();
      i += '>/dev/null'.length - 1;
      continue;
    }
    if (command.startsWith('&&', i) || command.startsWith('||', i)) {
      if (!flushSegment()) return null;
      nextOperator = command.slice(i, i + 2);
      i++;
      continue;
    }
    if (char === ';' || char === '|') {
      if (!flushSegment()) return null;
      nextOperator = char;
      continue;
    }
    if (/[&><(){}*?[\]~]/.test(char)) return null;
    if (char === '\\') {
      const next = command[++i];
      if (next === undefined) return null;
      word += next;
      started = true;
      continue;
    }
    if (char === '~' && !started) return null;
    word += char;
    started = true;
  }
  if (quote || !flushSegment()) return null;
  return segments;
}

function isTrustedCommandSequence(
  command: string,
  trustedCommands: string[],
  workdir: string,
  home: string,
  presetKeys: Record<string, string> = {},
) {
  const segments = trustedCommandSegments(command);
  if (!segments) return null;
  let cloneSeen = false;
  let cloneLsSeen = false;
  let cloneDest = '';
  const valid = segments.every(({ words, operator }, index) => {
    const executable = words[0];
    if (!executable) return false;
    if (cloneSeen) {
      if (!cloneLsSeen) {
        if (
          index !== 1 ||
          operator !== '&&' ||
          executable !== 'ls' ||
          !safeUtilityArgs(words, workdir, home)
        )
          return false;
        if (
          words
            .slice(1)
            .some(
              (arg) =>
                !arg.startsWith('-') && arg.replace(/\/+$/, '') !== cloneDest,
            )
        )
          return false;
        cloneLsSeen = true;
        return true;
      }
      if (
        operator !== '|' ||
        !['head', 'tail', 'grep', 'cut', 'sort', 'uniq', 'wc', 'jq'].includes(
          executable,
        )
      )
        return false;
      if (
        words
          .slice(1)
          .some(
            (arg, i, rest) =>
              !arg.startsWith('-') &&
              arg !== '-' &&
              !(/^\d+$/.test(arg) && ['-n', '-c'].includes(rest[i - 1] ?? '')),
          )
      )
        return false;
      return safeUtilityArgs(words, workdir, home);
    }
    if (trustedCommands.includes(executable)) {
      const presetKey = presetKeys[executable];
      const safe = safeTrustedCliArgs(words, workdir, home, presetKey);
      if (safe && isCloneSubcommand(words, presetKey)) {
        cloneSeen = true;
        cloneDest = cloneDestination(
          words.slice(3).filter((arg) => !arg.startsWith('-')),
        );
      }
      return safe;
    }
    if (index === 0 || !trustedReadOnlyUtilities.has(executable)) return false;
    return safeUtilityArgs(words, workdir, home);
  });
  return valid ? segments.map(({ words }) => words) : null;
}

function cliApprovalHash(command: string, cliCommands: string[], tool: string) {
  const parsed = trustedCommandSegments(command);
  const words = parsed?.length === 1 ? parsed[0]?.words : undefined;
  if (!words?.[0] || !cliCommands.includes(words[0]))
    return actionHash(tool, command);
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  return actionHash(tool, words.map(quote).join(' '));
}

type CliFlagKind =
  | 'value'
  | 'jq'
  | 'bool'
  | 'limit'
  | 'json'
  | 'repo'
  | 'owner';
type CliCommandSpec = {
  flags: Record<string, CliFlagKind>;
  positionals: {
    min: number;
    max: number;
    kind: 'ref' | 'path-in-cwd' | 'none';
  };
  jsonFields?: string[];
};
const noFlags: Record<string, CliFlagKind> = {};
const ghListFlags: Record<string, CliFlagKind> = {
  '--limit': 'limit',
  '-L': 'limit',
  '--json': 'json',
  '-q': 'jq',
  '--jq': 'jq',
  '--template': 'jq',
  '-t': 'jq',
  '--state': 'value',
  '--repo': 'repo',
  '-R': 'repo',
};
const ghViewFlags: Record<string, CliFlagKind> = {
  '--json': 'json',
  '-q': 'jq',
  '--jq': 'jq',
  '--template': 'jq',
  '-t': 'jq',
  '--repo': 'repo',
  '-R': 'repo',
};
const optionalRef = { min: 0, max: 1, kind: 'ref' as const };
const noPositionals = { min: 0, max: 0, kind: 'none' as const };
const ghRepoListJsonFields = `
  archivedAt assignableUsers codeOfConduct contactLinks createdAt defaultBranchRef
  deleteBranchOnMerge description diskUsage forkCount fundingLinks hasDiscussionsEnabled
  hasIssuesEnabled hasProjectsEnabled hasWikiEnabled homepageUrl id isArchived
  isBlankIssuesEnabled isEmpty isFork isInOrganization isMirror isPrivate
  isSecurityPolicyEnabled isTemplate isUserConfigurationRepository issueTemplates issues
  labels languages latestRelease licenseInfo mentionableUsers mergeCommitAllowed milestones
  mirrorUrl name nameWithOwner openGraphImageUrl owner parent primaryLanguage projects
  projectsV2 pullRequestTemplates pullRequests pushedAt rebaseMergeAllowed repositoryTopics
  securityPolicyUrl squashMergeAllowed sshUrl stargazerCount templateRepository updatedAt url
  usesCustomOpenGraphImage viewerCanAdminister viewerDefaultCommitEmail
  viewerDefaultMergeMethod viewerHasStarred viewerPermission viewerPossibleCommitEmails
  viewerSubscription visibility watchers
`
  .trim()
  .split(/\s+/);
const ghIssueListJsonFields = `
  assignees author blockedBy blocking body closed closedAt closedByPullRequestsReferences
  comments createdAt id isPinned issueType labels milestone number parent projectCards
  projectItems reactionGroups state stateReason subIssues subIssuesSummary title updatedAt url
`
  .trim()
  .split(/\s+/);
const ghPRListJsonFields = `
  additions assignees author autoMergeRequest baseRefName baseRefOid body changedFiles closed
  closedAt closingIssuesReferences comments commits createdAt deletions files fullDatabaseId
  headRefName headRefOid headRepository headRepositoryOwner id isCrossRepository isDraft labels
  latestReviews maintainerCanModify mergeCommit mergeStateStatus mergeable mergedAt mergedBy
  milestone number potentialMergeCommit projectCards projectItems reactionGroups reviewDecision
  reviewRequests reviews state statusCheckRollup title updatedAt url
`
  .trim()
  .split(/\s+/);
const ghRunListJsonFields = `
  attempt conclusion createdAt databaseId displayTitle event headBranch headSha name number
  startedAt status updatedAt url workflowDatabaseId workflowName
`
  .trim()
  .split(/\s+/);
const ghReleaseListJsonFields =
  `createdAt isDraft isImmutable isLatest isPrerelease name publishedAt tagName`.split(
    /\s+/,
  );
const ghSearchRepoJsonFields = `
  createdAt defaultBranch description forksCount fullName hasDownloads hasIssues hasPages
  hasProjects hasWiki homepage id isArchived isDisabled isFork isPrivate language license name
  openIssuesCount owner pushedAt size stargazersCount updatedAt url visibility watchersCount
`
  .trim()
  .split(/\s+/);
const ghSearchIssueJsonFields = `
  assignees author authorAssociation body closedAt commentsCount createdAt id isLocked
  isPullRequest labels number repository state title updatedAt url
`
  .trim()
  .split(/\s+/);
const ghSearchPRJsonFields = [...ghSearchIssueJsonFields, 'isDraft'];
const ghSearchFlags: Record<string, CliFlagKind> = {
  '--owner': 'owner',
  '--repo': 'repo',
  '-R': 'repo',
  '--json': 'json',
  '--jq': 'jq',
  '-q': 'jq',
  '--limit': 'limit',
  '-L': 'limit',
  '--sort': 'value',
  '--order': 'value',
  '--language': 'value',
  '--visibility': 'value',
  '--archived': 'bool',
  '--match': 'value',
};
const ghSearchIssueFlags: Record<string, CliFlagKind> = {
  '--repo': 'repo',
  '-R': 'repo',
  '--json': 'json',
  '--jq': 'jq',
  '-q': 'jq',
  '--limit': 'limit',
  '-L': 'limit',
  '--sort': 'value',
  '--order': 'value',
  '--state': 'value',
  '--author': 'owner',
  '--assignee': 'owner',
  '--label': 'value',
  '--milestone': 'value',
  '--match': 'value',
};
const ghSearchCodeFlags: Record<string, CliFlagKind> = {
  '--owner': 'owner',
  '--repo': 'repo',
  '-R': 'repo',
  '--json': 'json',
  '--jq': 'jq',
  '-q': 'jq',
  '--limit': 'limit',
  '-L': 'limit',
  '--language': 'value',
  '--filename': 'value',
  '--extension': 'value',
  '--match': 'value',
};
const ghSearchCommitFlags: Record<string, CliFlagKind> = {
  '--owner': 'owner',
  '--repo': 'repo',
  '-R': 'repo',
  '--json': 'json',
  '--jq': 'jq',
  '-q': 'jq',
  '--limit': 'limit',
  '-L': 'limit',
  '--author': 'owner',
  '--committer': 'owner',
  '--author-date': 'value',
  '--committer-date': 'value',
  '--match': 'value',
};
const ghCommands: Record<string, CliCommandSpec> = {
  'repo list': {
    flags: ghListFlags,
    positionals: noPositionals,
    jsonFields: ghRepoListJsonFields,
  },
  'repo view': { flags: ghViewFlags, positionals: optionalRef },
  'repo search': {
    flags: ghListFlags,
    positionals: { min: 1, max: 8, kind: 'ref' },
  },
  'repo clone': {
    flags: noFlags,
    positionals: { min: 1, max: 2, kind: 'path-in-cwd' },
  },
  'pr list': {
    flags: ghListFlags,
    positionals: noPositionals,
    jsonFields: ghPRListJsonFields,
  },
  'pr view': { flags: ghViewFlags, positionals: optionalRef },
  'pr status': { flags: ghViewFlags, positionals: noPositionals },
  'pr diff': { flags: ghViewFlags, positionals: optionalRef },
  'pr checks': { flags: ghViewFlags, positionals: optionalRef },
  'issue list': {
    flags: ghListFlags,
    positionals: noPositionals,
    jsonFields: ghIssueListJsonFields,
  },
  'issue view': { flags: ghViewFlags, positionals: optionalRef },
  'issue status': { flags: ghViewFlags, positionals: noPositionals },
  'run list': {
    flags: ghListFlags,
    positionals: noPositionals,
    jsonFields: ghRunListJsonFields,
  },
  'run view': { flags: ghViewFlags, positionals: optionalRef },
  'release list': {
    flags: ghListFlags,
    positionals: noPositionals,
    jsonFields: ghReleaseListJsonFields,
  },
  'release view': { flags: ghViewFlags, positionals: optionalRef },
  'search repos': {
    flags: ghSearchFlags,
    positionals: { min: 1, max: 8, kind: 'ref' },
    jsonFields: ghSearchRepoJsonFields,
  },
  'search issues': {
    flags: ghSearchIssueFlags,
    positionals: { min: 1, max: 8, kind: 'ref' },
    jsonFields: ghSearchIssueJsonFields,
  },
  'search prs': {
    flags: ghSearchIssueFlags,
    positionals: { min: 1, max: 8, kind: 'ref' },
    jsonFields: ghSearchPRJsonFields,
  },
  'search code': {
    flags: ghSearchCodeFlags,
    positionals: { min: 1, max: 8, kind: 'ref' },
    jsonFields: ['path', 'repository', 'sha', 'textMatches', 'url'],
  },
  'search commits': {
    flags: ghSearchCommitFlags,
    positionals: { min: 1, max: 8, kind: 'ref' },
    jsonFields: ['sha', 'commit', 'author', 'committer', 'url', 'repository'],
  },
  'auth status': { flags: noFlags, positionals: noPositionals },
};
const glabRepoFlags: Record<string, CliFlagKind> = {
  '--repo': 'repo',
  '-R': 'repo',
};
const glabCommands: Record<string, CliCommandSpec> = {
  'repo list': { flags: noFlags, positionals: noPositionals },
  'repo view': { flags: noFlags, positionals: optionalRef },
  'repo clone': {
    flags: noFlags,
    positionals: { min: 1, max: 2, kind: 'path-in-cwd' },
  },
  'mr list': { flags: glabRepoFlags, positionals: noPositionals },
  'mr view': { flags: glabRepoFlags, positionals: optionalRef },
  'issue list': { flags: glabRepoFlags, positionals: noPositionals },
  'issue view': { flags: glabRepoFlags, positionals: optionalRef },
};
const ghNeedsRepo = new Set([
  'pr list',
  'pr view',
  'pr status',
  'pr diff',
  'pr checks',
  'issue list',
  'issue view',
  'issue status',
  'run list',
  'run view',
  'release list',
  'release view',
]);
const glabNeedsRepo = new Set([
  'mr list',
  'mr view',
  'issue list',
  'issue view',
]);
const exactCliCommands: Record<string, Set<string>> = {
  vercel: new Set(['whoami', 'ls', 'list']),
  supabase: new Set(['whoami', 'ls', 'list']),
  stripe: new Set(['whoami', 'ls', 'list']),
  fly: new Set(['whoami', 'ls', 'list']),
};
function isCloneSubcommand(words: string[], presetKey?: string) {
  return (
    ['gh', 'glab'].includes(presetKey ?? '') &&
    words[1] === 'repo' &&
    words[2] === 'clone'
  );
}
function safeTrustedCliArgs(
  words: string[],
  workdir: string,
  home: string,
  presetKey?: string,
) {
  const tokens = words.slice(1);
  if (!presetKey) return false;
  if (exactCliCommands[presetKey])
    return (
      tokens.length === 1 && exactCliCommands[presetKey].has(tokens[0] ?? '')
    );
  const table =
    presetKey === 'gh'
      ? ghCommands
      : presetKey === 'glab'
        ? glabCommands
        : undefined;
  if (!table) return false;
  const key = tokens.slice(0, 2).join(' ');
  const spec = table[key];
  if (!spec) return false;
  const rest = tokens.slice(key.split(' ').length);
  const positional: string[] = [];
  let repoSpecified = false;
  const unsafeJq =
    /(?:^|[^\w])(?:env|input_filename|import|include|input|inputs|debug|stderr|getpath|__prog_args)(?:$|[^\w])|\$ENV|\$__loc__|@sh/;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? '';
    if (arg === '--' || arg.includes('@')) return false;
    if (arg.startsWith('-')) {
      const eq = arg.indexOf('=');
      const flag = eq < 0 ? arg : arg.slice(0, eq);
      const kind = spec.flags[flag];
      if (!kind || (!flag.startsWith('--') && flag.length !== 2)) return false;
      if (kind === 'bool') {
        if (eq >= 0 && !['true', 'false'].includes(arg.slice(eq + 1)))
          return false;
        continue;
      }
      let value: string;
      if (eq >= 0) {
        if (!flag.startsWith('--')) return false;
        value = arg.slice(eq + 1);
      } else value = rest[++i] ?? '';
      if (!value || value.startsWith('-') || value.includes('@')) return false;
      if (kind === 'jq' && unsafeJq.test(value)) return false;
      if (kind === 'value' && !/^[A-Za-z0-9_,.-]+$/.test(value)) return false;
      if (kind === 'owner' && !/^[A-Za-z0-9-]{1,39}$/.test(value)) return false;
      if (
        kind === 'repo' &&
        (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value) ||
          value.split('/').some((part) => part === '.' || part === '..'))
      )
        return false;
      if (kind === 'repo') repoSpecified = true;
      if (
        kind === 'json' &&
        !/^[A-Za-z][A-Za-z0-9]*(?:,[A-Za-z][A-Za-z0-9]*)*$/.test(value)
      )
        return false;
      if (
        kind === 'json' &&
        spec.jsonFields &&
        value.split(',').some((field) => !spec.jsonFields?.includes(field))
      )
        return false;
      if (
        kind === 'limit' &&
        (!/^\d{1,4}$/.test(value) || Number(value) < 1 || Number(value) > 1000)
      )
        return false;
      continue;
    }
    positional.push(arg);
  }
  const { min, max, kind } = spec.positionals;
  if (positional.length < min || positional.length > max) return false;
  if (key === 'repo view' && positional.length === 0 && !repoSpecified)
    return false;
  if (
    ((presetKey === 'gh' && ghNeedsRepo.has(key)) ||
      (presetKey === 'glab' && glabNeedsRepo.has(key))) &&
    !repoSpecified
  )
    return false;
  if (isCloneSubcommand(words, presetKey)) {
    const ref = positional[0] ?? '';
    if (!validCloneRef(ref)) return false;
    const dest = cloneDestination(positional);
    if (
      !dest ||
      !isRelativeSafeClonePath(dest) ||
      evaluate('Write', { file_path: dest }, workdir, home).decision !== 'allow'
    )
      return false;
    return true;
  }
  const searchQuery = key.startsWith('search ') || key === 'repo search';
  if (
    kind === 'ref' &&
    positional.some(
      (value) =>
        !(
          searchQuery
            ? /^[A-Za-z0-9_.& -]+$/
            : /^(?:[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*|\d+)$/
        ).test(value) ||
        value === '.' ||
        value === '..',
    )
  )
    return false;
  return true;
}
function validCloneRef(ref: string) {
  if (
    !/^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?)$/.test(
      ref,
    )
  )
    return false;
  const path = ref.startsWith('https://')
    ? ref.slice('https://github.com/'.length).replace(/\.git$/, '')
    : ref;
  return path.split('/').every((part) => part !== '.' && part !== '..');
}
function cloneDestination(positional: string[]) {
  if (positional[1]) return positional[1];
  return (
    (positional[0] ?? '')
      .split('/')
      .at(-1)
      ?.replace(/\.git$/, '') ?? ''
  );
}
function isRelativeSafeClonePath(value: string) {
  return (
    !value.startsWith('/') &&
    !value.startsWith('~') &&
    !value
      .split(/[\\/]+/)
      .some(
        (part) =>
          !part ||
          part === '.' ||
          part === '..' ||
          ['.claude', '.git'].includes(part.toLowerCase()),
      )
  );
}

function isPathLike(value: string) {
  return /^(?:\/|~\/|\.\.?\/|@)/.test(value);
}
function readPathAllowed(path: string, workdir: string, home: string) {
  const result = evaluate('Read', { file_path: path }, workdir, home);
  return result.decision === 'allow';
}

function safeUtilityArgs(words: string[], workdir: string, home: string) {
  const utility = words[0] ?? '';
  const allowed = safeUtilityFlags[utility];
  if (!allowed) return false;
  const args = words.slice(1);
  const grepHasExplicitPattern =
    utility === 'grep' &&
    args.some(
      (arg) =>
        arg === '-e' ||
        arg.startsWith('-e') ||
        (arg.startsWith('-') &&
          !arg.startsWith('--') &&
          arg.slice(1).includes('e')) ||
        arg === '--regexp' ||
        arg.startsWith('--regexp='),
    );
  const positional: string[] = [];
  const values = optionValueFlags[utility] ?? new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (/^-\d+$/.test(arg)) continue;
    if (arg.startsWith('-') && arg !== '-') {
      const eq = arg.indexOf('=');
      const flag = eq >= 0 ? arg.slice(0, eq) : arg;
      if (eq >= 0) {
        if (!allowed.has(arg) && !allowed.has(flag)) return false;
        const v = arg.slice(eq + 1);
        if (
          isPathLike(v) &&
          !readPathAllowed(v.startsWith('@') ? v.slice(1) : v, workdir, home)
        )
          return false;
        continue;
      }
      if (arg.startsWith('--')) {
        if (!allowed.has(arg)) return false;
        if (values.has(arg)) {
          const v = args[++i];
          if (v === undefined) return false;
          if (
            isPathLike(v) &&
            !readPathAllowed(v.startsWith('@') ? v.slice(1) : v, workdir, home)
          )
            return false;
        }
        continue;
      }
      const cluster = arg.slice(1);
      let consumes = false;
      for (let j = 0; j < cluster.length; j++) {
        const f = `-${cluster[j]}`;
        if (!allowed.has(f)) return false;
        if (values.has(f)) {
          let v = cluster.slice(j + 1);
          if (!v) v = args[++i] ?? '';
          if (!v) return false;
          if (
            isPathLike(v) &&
            !readPathAllowed(v.startsWith('@') ? v.slice(1) : v, workdir, home)
          )
            return false;
          consumes = true;
          break;
        }
      }
      if (consumes) continue;
    }
    positional.push(arg);
  }
  if (utility === 'uniq' && positional.length > 1) return false;
  if (
    utility === 'jq' &&
    /(?:^|[^\w])(?:env|input_filename|import|include|input|inputs|debug|stderr|getpath|__prog_args)(?:$|[^\w])|\$ENV|\$__loc__|@sh/.test(
      positional[0] ?? '',
    )
  )
    return false;
  const candidates =
    utility === 'jq'
      ? positional.slice(1)
      : utility === 'grep'
        ? grepHasExplicitPattern
          ? positional
          : positional.slice(1)
        : utility === 'echo'
          ? []
          : positional;
  return candidates.every(
    (v) =>
      v === '-' ||
      readPathAllowed(v.startsWith('@') ? v.slice(1) : v, workdir, home),
  );
}

export type GatewayEvents = {
  publish(event: GatewayEvent): void | Promise<void>;
};
export class GatewayError extends Error {
  constructor(
    public readonly code:
      | 'Forbidden'
      | 'NotFound'
      | 'Conflict'
      | 'RuleLimit'
      | 'ValidationError',
    message: string,
  ) {
    super(message);
  }
}
export type ToolDef = {
  name:
    | 'ask_user'
    | 'stay_silent'
    | 'delegate'
    | 'send_message'
    | 'create_task'
    | 'complete_task'
    | 'report_blocker'
    | 'resume_task'
    | 'approve_task'
    | 'reject_task'
    | 'update_memory'
    | 'update_team_memory'
    | 'add_rule'
    | 'submit_review'
    | 'records_define'
    | 'records_insert'
    | 'records_update'
    | 'records_delete'
    | 'records_query'
    | 'update_goal'
    | 'recall'
    | 'request_human_help'
    | 'desktop_request_session'
    | WhatsappToolName
    | WorkflowDraftToolName
    | 'start_conversation'
    | 'conversation_control';
  description: string;
  inputSchema: Record<string, unknown>;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function containsNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\0');
  if (Array.isArray(value)) return value.some(containsNul);
  if (value && typeof value === 'object')
    return Object.entries(value).some(
      ([key, item]) => key.includes('\0') || containsNul(item),
    );
  return false;
}

function containsRuleControl(text: string): boolean {
  return /[\p{Cc}\p{Cf}]/u.test(text);
}

function validPermissionInput(tool: string, value: unknown) {
  const supported = [
    'Bash',
    'Read',
    'Glob',
    'Grep',
    'Edit',
    'Write',
    'NotebookEdit',
    'ask_user',
    'WebFetch',
    'WebSearch',
  ];
  if (!supported.includes(tool)) return true;
  const input = asRecord(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (tool === 'Bash')
    return typeof input.command === 'string' && input.command.trim().length > 0;
  if (tool === 'ask_user') return true;
  if (tool === 'WebFetch') {
    if (typeof input.url !== 'string') return false;
    try {
      return ['http:', 'https:'].includes(new URL(input.url).protocol);
    } catch {
      return false;
    }
  }
  if (tool === 'WebSearch')
    return typeof input.query === 'string' && Boolean(input.query.trim());
  const path =
    input.file_path ?? input.path ?? input.notebook_path ?? input.base_path;
  if (tool === 'Glob' || tool === 'Grep')
    return (
      path === undefined || (typeof path === 'string' && Boolean(path.trim()))
    );
  if (typeof path !== 'string' || !path.trim()) return false;
  if (tool === 'Write' && typeof input.content !== 'string') return false;
  if (
    tool === 'Edit' &&
    (typeof input.old_string !== 'string' ||
      typeof input.new_string !== 'string')
  )
    return false;
  return true;
}

async function nextStepSeq(tx: Tx, runId: string) {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${schema.agentRunSteps.seq}), 0)` })
    .from(schema.agentRunSteps)
    .where(eq(schema.agentRunSteps.runId, runId));
  return Number(row?.n ?? 0) + 1;
}

async function lockRun(tx: Tx, runId: string) {
  await tx.execute(
    sql`select id from agent_runs where id = ${runId} for update`,
  );
}

async function insertStep(
  tx: Tx,
  orgId: string,
  runId: string,
  kind: 'approval' | 'question' | 'silent' | 'conversation_control',
  data: Record<string, unknown>,
) {
  await tx.insert(schema.agentRunSteps).values({
    id: newId(),
    orgId,
    runId,
    seq: await nextStepSeq(tx, runId),
    kind,
    data,
  });
}

/**
 * Campos estruturais do DTO de aprovação: `toolName` e, em `add_rule`, `addRule` com o texto salvo no pedido
 * (`input.text`, já aparado na criação). Compartilhado por todas as rotas/eventos que montam o DTO.
 */
export async function approvalToolFields(
  db: Db,
  row: Pick<
    typeof schema.approvals.$inferSelect,
    'toolName' | 'input' | 'agentId' | 'orgId'
  >,
): Promise<Pick<ApprovalDTO, 'toolName' | 'addRule' | 'mcpElicitation'>> {
  if (row.toolName === MCP_ELICITATION_APPROVAL_TYPE) {
    const data = asRecord(row.input);
    const serverName = strictText(data.serverName, 100);
    if (
      !/^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/.test(serverName) ||
      serverName.toLowerCase() === 'yard'
    )
      return { toolName: row.toolName };
    const rawField = asRecord(data.field);
    const fieldName = strictText(rawField.name, 100);
    const fieldTitle = strictText(rawField.title, 300);
    const fieldValue = rawField.value === ALLOW_ONCE;
    const fieldDescription = strictText(rawField.description, 300);
    const rawToolName = strictText(data.toolName, 200);
    const mcpElicitation: NonNullable<ApprovalDTO['mcpElicitation']> = {
      serverName,
      ...(rawToolName ? { toolName: rawToolName } : {}),
      ...(fieldName
        ? {
            field: {
              name: fieldName,
              ...(fieldTitle ? { title: fieldTitle } : {}),
              ...(fieldDescription ? { description: fieldDescription } : {}),
              ...(fieldValue ? { value: ALLOW_ONCE } : {}),
            },
          }
        : {}),
    };
    return { toolName: row.toolName, mcpElicitation };
  }
  if (row.toolName !== 'add_rule') return { toolName: row.toolName };
  const data = asRecord(row.input);
  const text = typeof data.text === 'string' ? data.text : null;
  if (text === null) return { toolName: row.toolName };
  const [agent] = await db
    .select({ name: schema.agents.name })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, row.orgId),
        eq(schema.agents.id, row.agentId),
      ),
    );
  return {
    toolName: row.toolName,
    addRule: { agentId: row.agentId, agentName: agent?.name ?? '', text },
  };
}

export const SCREEN_APPROVAL_TOOLS = [
  'desktop_session',
  'desktop_dangerous',
  'browser_navigate',
  'browser_submit',
] as const;
type ScreenApprovalTool = (typeof SCREEN_APPROVAL_TOOLS)[number];
const DESKTOP_APPROVAL_TOOLS = ['desktop_session', 'desktop_dangerous'];
const SCREEN_APPROVAL_TTL = 10 * 60_000;
const HELP_TTL = 30 * 60_000;
const MCP_ELICITATION_TIMEOUT = 230_000;
const MCP_ELICITATION_APPROVAL_TYPE = '__yard_internal_mcp_elicitation__';
/** Entre leituras do cartão; a pessoa não percebe a diferença e o banco não sofre. */
const MCP_ELICITATION_POLL = 500;
/**
 * Cartões com uma chamada esperando neste processo (R15). Depois de queda do runner ou reinício do servidor o cartão
 * some daqui, e a decisão é recusada.
 */
const liveMcpElicitations = new Map<string, () => boolean>();
const MCP_ELICITATION_REPORTED = {
  approved: 'yard_mcp_elicitation:approved',
  denied: 'yard_mcp_elicitation:denied',
  notReceived: 'yard_mcp_elicitation:not_received',
  reported: 'yard_mcp_elicitation:reported',
} as const;
const MCP_ELICITATION_REASONS = {
  unsupportedUrl: 'yard_mcp_elicitation_url_unsupported',
  unsupportedSchema: 'yard_mcp_elicitation_schema_unsupported',
  invalidMessage: 'yard_mcp_elicitation_message_invalid',
  notReceived: 'yard_mcp_elicitation_not_received',
  duplicate: 'yard_mcp_elicitation_duplicate',
  limit: 'yard_mcp_elicitation_limit',
} as const;
/** Teto de saltos de uma conversa entre agentes: cada agente pode responder mais de uma vez até este limite. */
export const CONVERSATION_MAX_HOPS = 10;
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/gu;
const SYSTEM_REASONS: Record<string, string> = {
  permissions_revoked: 'as permissões do macOS foram revogadas',
  stopped_by_user: 'a pessoa parou o desktop',
  disabled: 'o desktop foi desligado',
  run_ended: 'a execução terminou',
  expired: 'a sessão de desktop expirou',
  desktop_machine_busy: 'outro agente usa o desktop dessa máquina',
  desktop_disabled: 'o desktop foi desligado',
  desktop_permissions_missing: 'as permissões do macOS não estão concedidas',
};
const VALIDITY_LABEL: Record<string, string> = { '15m': '15 min', '1h': '1 h' };
const APPROVAL_PENDING_TEXT =
  'approval_pending: Aguardando aprovação. Encerre o turno agora; você será retomado com a decisão.';

/** Linha entregue ao agente na retomada (tabela do contrato R3). */
export function approvalDeliveryLine(
  row: Pick<
    typeof schema.approvals.$inferSelect,
    'toolName' | 'status' | 'title' | 'validity'
  > & { systemReason?: string | null },
  person: string,
  opts: { until?: string; system?: string } = {},
): string {
  const system = opts.system ?? row.systemReason ?? undefined;
  if (row.toolName === MCP_ELICITATION_APPROVAL_TYPE) return '';
  if (row.status === 'denied' && system) return `Cancelado: ${system}.`;
  if (row.toolName === 'add_rule')
    return row.status === 'approved'
      ? `Regra aprovada por ${person}: ${row.title}. A regra foi salva.`
      : row.status === 'denied'
        ? `Regra rejeitada por ${person}: ${row.title}. A regra não foi salva.`
        : `Pedido para salvar regra expirou: ${row.title}. A regra não foi salva.`;
  if (row.status === 'approved' && row.toolName === 'desktop_session') {
    if (row.validity === 'run')
      return `Aprovado por ${person}: sessão de desktop até o fim da execução (sem horário limite). Use as ferramentas desktop_*.`;
    const label = VALIDITY_LABEL[row.validity ?? ''] ?? row.validity ?? '';
    return `Aprovado por ${person}: sessão de desktop por ${label}${opts.until ? ` (válida até ${opts.until})` : ''}. Use as ferramentas desktop_*.`;
  }
  // Quem envia o que foi aprovado é a fila do WhatsApp, não o agente.
  if (row.status === 'approved' && row.toolName === 'whatsapp_send_text')
    return `Aprovado por ${person}: ${row.title}. O sistema já está enviando essa mensagem. Não envie de novo; siga com o que falta ou conclua.`;
  return row.status === 'approved'
    ? `Aprovado por ${person}: ${row.title}. Pode executar agora.`
    : row.status === 'denied'
      ? `Negado por ${person}: ${row.title}. Não execute; siga sem isso ou proponha alternativa.`
      : `Pedido de aprovação expirou: ${row.title}.`;
}

function cleanText(value: unknown, max: number) {
  if (typeof value !== 'string') return '';
  return Array.from(value.replace(CONTROL_OR_FORMAT, '').trim())
    .slice(0, max)
    .join('');
}

/** Texto de pedido do agente: sem controle/Cf; vazio ou acima do limite vira '' (rejeitado, nunca truncado). */
function strictText(value: unknown, max: number) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(CONTROL_OR_FORMAT, '').trim();
  return Array.from(cleaned).length > max ? '' : cleaned;
}

function validHookId(value: unknown) {
  const id = strictText(value, 200);
  return id && !id.startsWith('${') ? id : '';
}

function mcpElicitationToolSuffix(serverName: string, value: unknown) {
  const name = strictText(value, 300);
  const prefix = `mcp__${serverName}__`;
  if (!name.startsWith(prefix) || name.length <= prefix.length) return '';
  return strictText(name.slice(prefix.length), 200);
}

/** Texto do conector com as quebras de linha dele; vazio ou acima do limite vira ''. */
function connectorMessage(value: unknown, max: number) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .split(/\r\n?|\n/)
    .map((line) => line.replace(CONTROL_OR_FORMAT, '').trimEnd())
    .join('\n')
    .trim();
  return Array.from(cleaned).length > max ? '' : cleaned;
}

/** Anotações de esquema que não mudam a resposta (R16). */
const SCHEMA_NOTES = [
  '$schema',
  '$id',
  '$comment',
  'additionalProperties',
  'default',
];

const ALLOW_ONCE = 'ALLOW_ONCE';

/**
 * Escolha com ALLOW_ONCE (formato do Google Workspace), em `enum` ou em `oneOf`, nunca nos dois. As opções permanentes
 * nunca são enviadas, e os rótulos do conector não chegam ao cartão: poderiam dizer o contrário do valor.
 */
function offersAllowOnce(field: Record<string, unknown>): boolean {
  if (field.type !== 'string') return false;
  let values: unknown[];
  if (Array.isArray(field.enum) && field.oneOf === undefined) {
    if (
      field.enumNames !== undefined &&
      (!Array.isArray(field.enumNames) ||
        field.enumNames.length !== field.enum.length)
    )
      return false;
    values = field.enum;
  } else if (
    Array.isArray(field.oneOf) &&
    field.enum === undefined &&
    field.enumNames === undefined
  ) {
    const options = field.oneOf.map(asRecord);
    if (
      options.some((option) =>
        Object.keys(option).some(
          (key) => !['const', 'title', 'description'].includes(key),
        ),
      )
    )
      return false;
    values = options.map((option) => option.const);
  } else return false;
  return (
    values.every((value) => typeof value === 'string') &&
    new Set(values).size === values.length &&
    values.includes(ALLOW_ONCE)
  );
}

function parseMcpElicitationForm(value: unknown):
  | {
      ok: true;
      content: Record<string, unknown>;
      field?: {
        name: string;
        title?: string;
        description?: string;
        value?: 'ALLOW_ONCE';
      };
    }
  | { ok: false; reason: string } {
  let requested = value;
  if (typeof requested === 'string') {
    if (requested.length > 16_384) {
      return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
    }
    try {
      requested = JSON.parse(requested) as unknown;
    } catch {
      return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
    }
  }
  if (
    requested === null ||
    typeof requested !== 'object' ||
    Array.isArray(requested)
  )
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  try {
    if (JSON.stringify(requested).length > 16_384)
      return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  } catch {
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  }
  const schema = requested as Record<string, unknown>;
  const normalizedText = (candidate: unknown, max: number) => {
    if (candidate === undefined) return { ok: true as const, value: undefined };
    if (typeof candidate !== 'string') return { ok: false as const };
    const value = strictText(candidate, max);
    if (candidate.trim() && !value) return { ok: false as const };
    return { ok: true as const, value: value || undefined };
  };
  const schemaTitle = normalizedText(schema.title, 120);
  const schemaDescription = normalizedText(schema.description, 300);
  if (
    Object.keys(schema).some(
      (key) =>
        ![
          'type',
          'properties',
          'required',
          'title',
          'description',
          ...SCHEMA_NOTES,
        ].includes(key),
    ) ||
    schema.type !== 'object' ||
    !schemaTitle.ok ||
    !schemaDescription.ok
  )
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  const properties = schema.properties;
  if (
    properties === null ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  )
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  const entries = Object.entries(properties as Record<string, unknown>);
  const required = schema.required;
  if (
    required !== undefined &&
    (!Array.isArray(required) ||
      required.some((item) => typeof item !== 'string') ||
      new Set(required).size !== required.length)
  )
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  if (entries.length === 0) {
    return required === undefined ||
      (Array.isArray(required) && required.length === 0)
      ? { ok: true, content: {} }
      : { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  }
  if (entries.length !== 1)
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  const [field, rawFieldSchema] = entries[0] ?? [];
  if (
    !field ||
    field.length > 100 ||
    /[\p{Cc}\p{Cf}]/u.test(field) ||
    rawFieldSchema === null ||
    typeof rawFieldSchema !== 'object' ||
    Array.isArray(rawFieldSchema)
  )
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  const fieldSchema = rawFieldSchema as Record<string, unknown>;
  const fieldTitle = normalizedText(fieldSchema.title, 300);
  const fieldDescription = normalizedText(fieldSchema.description, 300);
  const allowOnce = offersAllowOnce(fieldSchema);
  if (
    (fieldSchema.type !== 'boolean' && !allowOnce) ||
    !fieldTitle.ok ||
    !fieldDescription.ok ||
    Object.keys(fieldSchema).some(
      (key) =>
        ![
          'type',
          'title',
          'description',
          ...SCHEMA_NOTES,
          ...(allowOnce ? ['enum', 'enumNames', 'oneOf'] : []),
        ].includes(key),
    ) ||
    (required !== undefined &&
      !(
        Array.isArray(required) &&
        (required.length === 0 ||
          (required.length === 1 && required[0] === field))
      ))
  )
    return { ok: false, reason: MCP_ELICITATION_REASONS.unsupportedSchema };
  const displayTitle = fieldTitle.value ?? schemaTitle.value;
  const displayDescription = fieldDescription.value ?? schemaDescription.value;
  return {
    ok: true,
    content: { [field]: allowOnce ? ALLOW_ONCE : true },
    field: {
      name: field,
      ...(displayTitle ? { title: displayTitle } : {}),
      ...(displayDescription ? { description: displayDescription } : {}),
      ...(allowOnce ? { value: ALLOW_ONCE } : {}),
    },
  };
}

async function approvalDTO(
  db: Db,
  row: typeof schema.approvals.$inferSelect,
): Promise<ApprovalDTO> {
  const [run] = await db
    .select({ taskId: schema.agentRuns.taskId })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, row.runId));
  let decidedBy: ApprovalDTO['decidedBy'] = null;
  if (row.decidedByMemberId) {
    const [member] = await db
      .select({ id: schema.members.id, name: schema.user.name })
      .from(schema.members)
      .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
      .where(eq(schema.members.id, row.decidedByMemberId));
    if (member) decidedBy = member;
  }
  return {
    id: row.id,
    runId: row.runId,
    agentId: row.agentId,
    channelId: row.channelId,
    taskId: run?.taskId ?? null,
    title: row.title,
    detail: row.detail,
    ...(await approvalToolFields(db, row)),
    status: row.status as ApprovalStatus,
    decidedBy,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    deciderScope: row.deciderScope as 'channel' | 'owner',
    validity: row.validity,
    directory: row.directory,
    reason: row.reason,
    risk: row.risk as ApprovalDTO['risk'],
  };
}

async function questionDTO(
  db: Db,
  row: typeof schema.agentQuestions.$inferSelect,
): Promise<QuestionDTO> {
  const [run] = await db
    .select({ taskId: schema.agentRuns.taskId })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, row.runId));
  let answeredBy: QuestionDTO['answeredBy'] = null;
  if (row.answeredByMemberId) {
    const [member] = await db
      .select({ id: schema.members.id, name: schema.user.name })
      .from(schema.members)
      .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
      .where(eq(schema.members.id, row.answeredByMemberId));
    if (member) answeredBy = member;
  }
  return {
    id: row.id,
    runId: row.runId,
    agentId: row.agentId,
    channelId: row.channelId,
    taskId: run?.taskId ?? null,
    question: row.question,
    options: row.options as string[],
    status: row.status as QuestionStatus,
    answer: row.answer,
    answeredBy,
    createdAt: row.createdAt.toISOString(),
  };
}

async function memberCanSeeTask(
  tx: Tx,
  orgId: string,
  memberId: string,
  taskId: string,
) {
  const [task] = await tx
    .select({
      originChannelId: schema.tasks.originChannelId,
      createdByMemberId: schema.tasks.createdByMemberId,
      assigneeMemberId: schema.tasks.assigneeMemberId,
    })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.orgId, orgId)));
  if (!task) return false;
  if (
    !task.originChannelId ||
    task.createdByMemberId === memberId ||
    task.assigneeMemberId === memberId
  )
    return true;
  const [membership] = await tx
    .select({ id: schema.channelMembers.id })
    .from(schema.channelMembers)
    .where(
      and(
        eq(schema.channelMembers.orgId, orgId),
        eq(schema.channelMembers.channelId, task.originChannelId),
        eq(schema.channelMembers.memberId, memberId),
      ),
    );
  return Boolean(membership);
}

const KNOWN_YARD_WRITE_TOOLS = new Set([
  'ask_user',
  'delegate',
  'send_message',
  'create_task',
  'resume_task',
  'approve_task',
  'reject_task',
  'update_memory',
  'update_team_memory',
  'add_rule',
  'request_human_help',
  'desktop_request_session',
  'yard_request_approval',
  'start_conversation',
]);
function isKnownYardTool(name: string) {
  return (
    KNOWN_YARD_WRITE_TOOLS.has(name) ||
    isRecordsTool(name) ||
    isGoalTool(name) ||
    isWhatsappTool(name)
  );
}

export function createToolGateway(deps: {
  db: Db;
  queue: JobQueue;
  events: GatewayEvents;
  clock?: () => Date;
  cleanupDevWorktree?: EngineDeps['cleanupDevWorktree'];
  /** Encerra as sessões de tela da execução quando ela termina (passo 10). */
  endRunSessions?: (
    orgId: string,
    runId: string,
    reason: 'run_ended',
  ) => Promise<unknown>;
  /** Embedder da ferramenta `recall` (GUI-31); padrão: hash local. */
  embedder?: Embedder;
  /** Limites de envio do WhatsApp (GUI-54, R3). */
  whatsappLimits?: WhatsappSendLimits;
  /** Prazo de confirmação MCP, injetável para os testes do gateway. */
  mcpElicitationTimeoutMs?: number;
  /** Pausa entre leituras da aprovação MCP; injetável nos testes com relógio falso. */
  mcpElicitationWait?: (milliseconds: number) => Promise<void>;
}) {
  const { db, queue, events } = deps;
  const embedder = deps.embedder ?? createHashEmbedder();
  const clock = deps.clock ?? (() => new Date());
  const mcpElicitationTimeoutMs = Math.max(
    5,
    deps.mcpElicitationTimeoutMs ?? MCP_ELICITATION_TIMEOUT,
  );
  const mcpElicitationWait =
    deps.mcpElicitationWait ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const cliProxyGrants = new Map<string, number>();
  const cliProxyGrantKey = (
    runId: string,
    turnSeq: number,
    command: string,
    argv: string[],
    cwd: string,
  ) => JSON.stringify([runId, turnSeq, command, argv, cwd]);
  const clearCLIGrants = (runId: string, turnSeq?: number) => {
    for (const key of cliProxyGrants.keys()) {
      try {
        const parsed = JSON.parse(key) as [string, number];
        if (
          parsed[0] === runId &&
          (turnSeq === undefined || parsed[1] !== turnSeq)
        )
          cliProxyGrants.delete(key);
      } catch {
        cliProxyGrants.delete(key);
      }
    }
  };

  function grantApprovedCLIInvocations(
    ctx: TurnCtx,
    input: unknown,
    workdir: string,
  ) {
    if (!ctx.cliCommands?.length) return;
    const command = asRecord(input).command;
    if (typeof command !== 'string') return;
    const segments = trustedCommandSegments(command);
    if (!segments) return;
    const cwd = resolvePhysicalPath(resolve(workdir));
    if (!cwd) return;
    clearCLIGrants(ctx.runId, ctx.turnSeq);
    const expiresAt = Date.now() + 60_000;
    for (const segment of segments) {
      const [executable, ...argv] = segment.words;
      if (executable && ctx.cliCommands.includes(executable))
        cliProxyGrants.set(
          cliProxyGrantKey(ctx.runId, ctx.turnSeq, executable, argv, cwd),
          expiresAt,
        );
    }
  }

  /** Fontes do texto da pessoa para a guarda de URL (passo 11 · 05, R2). */
  async function personTexts(
    tx: Tx,
    run: {
      triggerMessageId: string | null;
      taskId: string | null;
      channelId: string | null;
    },
  ): Promise<string[]> {
    const texts: string[] = [];
    if (run.triggerMessageId) {
      const [trigger] = await tx
        .select({ body: schema.messages.body })
        .from(schema.messages)
        .where(eq(schema.messages.id, run.triggerMessageId));
      if (trigger) texts.push(trigger.body);
    }
    if (run.taskId) {
      const [task] = await tx
        .select({
          title: schema.tasks.title,
          description: schema.tasks.description,
        })
        .from(schema.tasks)
        .where(eq(schema.tasks.id, run.taskId));
      if (task) texts.push(task.title, task.description);
    }
    if (run.channelId) {
      const recent = await tx
        .select({ body: schema.messages.body })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.channelId, run.channelId),
            eq(schema.messages.authorKind, 'member'),
          ),
        )
        .orderBy(desc(schema.messages.createdAt))
        .limit(20);
      texts.push(...recent.map((m) => m.body));
    }
    return texts;
  }

  async function pendingCount(tx: Tx, ctx: TurnCtx) {
    const steps = await tx
      .select({
        data: schema.agentRunSteps.data,
        kind: schema.agentRunSteps.kind,
      })
      .from(schema.agentRunSteps)
      .where(
        and(
          eq(schema.agentRunSteps.runId, ctx.runId),
          inArray(schema.agentRunSteps.kind, ['approval', 'question']),
        ),
      );
    const approvalIds: string[] = [];
    const questionIds: string[] = [];
    for (const step of steps) {
      const data = asRecord(step.data);
      if (data.turnSeq !== ctx.turnSeq) continue;
      if (step.kind === 'approval' && typeof data.approvalId === 'string')
        approvalIds.push(data.approvalId);
      if (step.kind === 'question' && typeof data.questionId === 'string')
        questionIds.push(data.questionId);
    }
    // This is a per-turn creation budget, so deciding an item does not free a slot.
    return approvalIds.length + questionIds.length;
  }

  async function remaining(tx: Tx, runId: string) {
    const [approvals, questions] = await Promise.all([
      tx
        .select({ id: schema.approvals.id })
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, runId),
            eq(schema.approvals.status, 'pending'),
          ),
        ),
      tx
        .select({ id: schema.agentQuestions.id })
        .from(schema.agentQuestions)
        .where(
          and(
            eq(schema.agentQuestions.runId, runId),
            eq(schema.agentQuestions.status, 'pending'),
          ),
        ),
    ]);
    return { approvals: approvals.length, questions: questions.length };
  }

  async function resumeIfReady(tx: Tx, runId: string) {
    const [run] = await tx
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    if (!run || !['waiting_approval', 'waiting_input'].includes(run.status))
      return null;
    const pendings = await remaining(tx, runId);
    const [helpPending] = await tx
      .select({ id: schema.runHumanHelp.id })
      .from(schema.runHumanHelp)
      .where(
        and(
          eq(schema.runHumanHelp.runId, runId),
          eq(schema.runHumanHelp.status, 'pending'),
        ),
      );
    if (helpPending && !pendings.approvals && !pendings.questions) {
      const [updated] = await tx
        .update(schema.agentRuns)
        .set({ status: 'waiting_human', heartbeatAt: nextRunHeartbeat(clock) })
        .where(
          and(
            eq(schema.agentRuns.id, runId),
            inArray(schema.agentRuns.status, [
              'waiting_approval',
              'waiting_input',
            ]),
          ),
        )
        .returning({
          id: schema.agentRuns.id,
          orgId: schema.agentRuns.orgId,
          channelId: schema.agentRuns.channelId,
          taskId: schema.agentRuns.taskId,
        });
      return updated ?? null;
    }
    if (pendings.approvals + pendings.questions) {
      if (
        run.status === 'waiting_approval' &&
        !pendings.approvals &&
        pendings.questions
      ) {
        const [updated] = await tx
          .update(schema.agentRuns)
          .set({
            status: 'waiting_input',
            heartbeatAt: nextRunHeartbeat(clock),
          })
          .where(
            and(
              eq(schema.agentRuns.id, runId),
              eq(schema.agentRuns.status, 'waiting_approval'),
            ),
          )
          .returning({
            id: schema.agentRuns.id,
            orgId: schema.agentRuns.orgId,
            channelId: schema.agentRuns.channelId,
            taskId: schema.agentRuns.taskId,
          });
        return updated ?? null;
      }
      return null;
    }
    const activeChildren = await tx
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.parentRunId, runId),
          inArray(schema.agentRuns.status, [
            'queued',
            'running',
            'waiting_approval',
            'waiting_input',
            'waiting_agents',
            'waiting_human',
          ]),
        ),
      );
    if (activeChildren.length) {
      const [updated] = await tx
        .update(schema.agentRuns)
        .set({
          status: 'waiting_agents',
          heartbeatAt: nextRunHeartbeat(clock),
        })
        .where(
          and(
            eq(schema.agentRuns.id, runId),
            inArray(schema.agentRuns.status, [
              'waiting_approval',
              'waiting_input',
            ]),
          ),
        )
        .returning({
          id: schema.agentRuns.id,
          orgId: schema.agentRuns.orgId,
          channelId: schema.agentRuns.channelId,
          taskId: schema.agentRuns.taskId,
        });
      return updated ?? null;
    }
    const [updated] = await tx
      .update(schema.agentRuns)
      .set({
        status: 'queued',
        heartbeatAt: nextRunHeartbeat(clock),
        turnSeq: sql`${schema.agentRuns.turnSeq} + 1`,
      })
      .where(
        and(
          eq(schema.agentRuns.id, runId),
          inArray(schema.agentRuns.status, [
            'waiting_approval',
            'waiting_input',
          ]),
        ),
      )
      .returning({
        turnSeq: schema.agentRuns.turnSeq,
        orgId: schema.agentRuns.orgId,
        channelId: schema.agentRuns.channelId,
      });
    if (!updated) return null;
    await queue.enqueue(tx, {
      name: 'agent_run.execute',
      payload: { runId },
      jobKey: `run:${runId}:${updated.turnSeq}`,
      priority: 0,
    });
    return {
      id: runId,
      orgId: updated.orgId,
      channelId: updated.channelId,
      taskId: run.taskId,
    };
  }

  async function createApproval(
    ctx: TurnCtx,
    tool: string,
    input: unknown,
    evaluation: ReturnType<typeof evaluate>,
    hash: string,
    workdir: string,
  ) {
    const channelId = ctx.channelId;
    const result = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            channelId
              ? eq(schema.agentRuns.channelId, channelId)
              : isNull(schema.agentRuns.channelId),
            eq(schema.agentRuns.status, 'running'),
          ),
        );
      if (!run || run.turnSeq !== ctx.turnSeq)
        return { status: 'invalid' as const };
      const [approved] = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.actionHash, hash),
            eq(schema.approvals.status, 'approved'),
            isNull(schema.approvals.executedAt),
          ),
        );
      if (approved) {
        const [claimed] = await tx
          .update(schema.approvals)
          .set({ executedAt: clock() })
          .where(
            and(
              eq(schema.approvals.id, approved.id),
              eq(schema.approvals.status, 'approved'),
              isNull(schema.approvals.executedAt),
            ),
          )
          .returning({ id: schema.approvals.id });
        if (claimed) return { status: 'allow' as const };
      }
      const [existing] = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.actionHash, hash),
            eq(schema.approvals.status, 'pending'),
          ),
        );
      if (existing)
        return {
          status: 'pending' as const,
          approval: existing,
          created: false,
        };
      if ((await pendingCount(tx, ctx)) >= 3)
        return { status: 'limit' as const };
      const urlWarning =
        tool === 'Bash'
          ? unmentionedWarning(
              unmentionedHosts(
                extractHosts(textField(input, 'command')),
                await personTexts(tx, run),
              ),
            )
          : null;
      const id = newId();
      const [approval] = await tx
        .insert(schema.approvals)
        .values({
          id,
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          channelId,
          toolName: tool,
          input: input as object,
          actionHash: hash,
          title: evaluation.title,
          detail: evaluation.detail,
          directory: isAbsolute(workdir) ? workdir : null,
          reason: urlWarning
            ? `${urlWarning} ${evaluation.message}`
            : evaluation.message,
          risk: tool === 'Bash' || urlWarning ? 'high' : 'medium',
          expiresAt: new Date(clock().getTime() + DAY),
        })
        .returning();
      await insertStep(tx, ctx.orgId, ctx.runId, 'approval', {
        approvalId: id,
        status: 'pending',
        turnSeq: ctx.turnSeq,
      });
      return { status: 'pending' as const, approval, created: true };
    });
    if (result.status === 'invalid')
      return {
        behavior: 'deny' as const,
        message: 'A execução não está ativa; não tente repetir a chamada.',
      };
    if (result.status === 'allow') {
      if (tool === 'Bash') grantApprovedCLIInvocations(ctx, input, workdir);
      return { behavior: 'allow' as const, updatedInput: input };
    }
    if (result.status === 'limit')
      return {
        behavior: 'deny' as const,
        message:
          'Você já pediu 3 coisas neste turno. Termine sua resposta agora explicando o que está esperando.',
      };
    if (!result.approval)
      return {
        behavior: 'deny' as const,
        message:
          'Não foi possível criar a aprovação. Continue com uma alternativa segura.',
      };
    if (result.created) {
      const approval = await approvalDTO(db, result.approval);
      await events.publish({
        type: 'approval.updated',
        orgId: ctx.orgId,
        channelId,
        taskId: approval.taskId,
        approval,
      });
    }
    return {
      behavior: 'deny' as const,
      message: `Pedi aprovação para: ${result.approval.title}. Não tente de novo agora; termine sua resposta dizendo o que está esperando.`,
    };
  }

  function elicitationHookReply(
    action: 'accept' | 'decline' | 'cancel',
    content?: Record<string, unknown>,
  ) {
    return {
      hookSpecificOutput: {
        hookEventName: 'Elicitation',
        action,
        ...(action === 'accept' ? { content: content ?? {} } : {}),
      },
    };
  }

  async function requestMcpElicitation(
    ctx: TurnCtx,
    requestId: string,
    rawInput: unknown,
    isActive: () => boolean = () => true,
  ) {
    const input = asRecord(rawInput);
    const serverName = strictText(input.mcp_server_name, 100);
    const message = connectorMessage(input.message, 2_000);
    const elicitationId = validHookId(input.elicitation_id);
    const toolUseId = validHookId(input.tool_use_id);
    const toolName = mcpElicitationToolSuffix(serverName, input.mcp_tool_name);
    if (
      !/^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/.test(serverName) ||
      serverName.toLowerCase() === 'yard' ||
      !ctx.mcpServers?.some((server) => server.name === serverName) ||
      !requestId ||
      requestId.length > 200 ||
      requestId.includes('\0')
    )
      return elicitationHookReply('cancel');

    let unsupportedReason: string | null = null;
    const mode = input.mode;
    if (
      mode === 'url' ||
      (typeof input.url === 'string' && input.url.length > 0)
    )
      unsupportedReason = MCP_ELICITATION_REASONS.unsupportedUrl;
    else if (mode !== undefined && mode !== 'form')
      unsupportedReason = MCP_ELICITATION_REASONS.unsupportedSchema;
    else if (!message)
      unsupportedReason = MCP_ELICITATION_REASONS.invalidMessage;
    const form = unsupportedReason
      ? null
      : parseMcpElicitationForm(input.requested_schema);
    if (form && !form.ok) unsupportedReason = form.reason;

    const hash = actionHash(MCP_ELICITATION_APPROVAL_TYPE, {
      requestId: elicitationId || requestId,
      turnSeq: ctx.turnSeq,
    });
    const result = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      // A espera pela trava pode ter passado do prazo do hub: sem chamada viva não nasce cartão.
      if (!isActive()) return { kind: 'inactive' as const };
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            eq(schema.agentRuns.status, 'running'),
            eq(schema.agentRuns.turnSeq, ctx.turnSeq),
          ),
        );
      if (!run) return { kind: 'inactive' as const };
      const [duplicate] = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.actionHash, hash),
          ),
        );
      if (duplicate) {
        return { kind: 'duplicate' as const, approval: duplicate };
      }
      const activeApprovals = await tx
        .select({ toolName: schema.approvals.toolName })
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.status, 'pending'),
          ),
        );
      const pendingElicitation = activeApprovals.some(
        (approval) => approval.toolName === MCP_ELICITATION_APPROVAL_TYPE,
      );
      const pendingLimit = (await pendingCount(tx, ctx)) >= 3;
      const reason = unsupportedReason
        ? unsupportedReason
        : pendingElicitation
          ? MCP_ELICITATION_REASONS.duplicate
          : pendingLimit
            ? MCP_ELICITATION_REASONS.limit
            : null;
      const status = reason ? 'expired' : 'pending';
      const id = newId();
      const createdHash =
        pendingElicitation || pendingLimit
          ? actionHash(MCP_ELICITATION_APPROVAL_TYPE, {
              requestId,
              duplicateId: id,
            })
          : hash;
      const [approval] = await tx
        .insert(schema.approvals)
        .values({
          id,
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          channelId: ctx.channelId,
          toolName: MCP_ELICITATION_APPROVAL_TYPE,
          input: {
            requestId,
            elicitationId,
            serverName,
            turnSeq: ctx.turnSeq,
            ...(toolUseId ? { toolUseId } : {}),
            ...(toolName ? { toolName } : {}),
            ...(form?.ok && form.field ? { field: form.field } : {}),
          } as object,
          actionHash: createdHash,
          title: serverName,
          detail: message,
          status,
          ...(reason
            ? { reason, systemReason: MCP_ELICITATION_REPORTED.notReceived }
            : {}),
          risk: 'medium',
          expiresAt: new Date(clock().getTime() + mcpElicitationTimeoutMs),
        })
        .returning();
      if (status === 'pending')
        await insertStep(tx, ctx.orgId, ctx.runId, 'approval', {
          approvalId: id,
          status,
          turnSeq: ctx.turnSeq,
        });
      return { kind: status, approval } as const;
    });
    if (
      result.kind === 'inactive' ||
      result.kind === 'duplicate' ||
      !result.approval
    )
      return elicitationHookReply('cancel');

    const live = result.approval;
    liveMcpElicitations.set(live.id, isActive);
    try {
      const approval = await approvalDTO(db, result.approval);
      await events.publish({
        type: 'approval.updated',
        orgId: ctx.orgId,
        channelId: ctx.channelId,
        taskId: approval.taskId,
        approval,
      });
      if (result.kind === 'expired') return elicitationHookReply('cancel');

      const deadline = result.approval.expiresAt.getTime();
      while (true) {
        const [[run], [current]] = await Promise.all([
          db
            .select({
              status: schema.agentRuns.status,
              turnSeq: schema.agentRuns.turnSeq,
            })
            .from(schema.agentRuns)
            .where(
              and(
                eq(schema.agentRuns.id, ctx.runId),
                eq(schema.agentRuns.orgId, ctx.orgId),
              ),
            ),
          db
            .select()
            .from(schema.approvals)
            .where(eq(schema.approvals.id, result.approval.id)),
        ]);
        if (
          !isActive() ||
          run?.status !== 'running' ||
          run?.turnSeq !== ctx.turnSeq
        ) {
          await expireMcpElicitation(result.approval.id, 'inactive');
          await markMcpElicitationResult(result.approval.id, 'not_received');
          return elicitationHookReply('cancel');
        }
        if (current?.status === 'approved') {
          await markMcpElicitationResult(result.approval.id, 'approved');
          return elicitationHookReply('accept', form?.ok ? form.content : {});
        }
        if (current?.status === 'denied') {
          await markMcpElicitationResult(result.approval.id, 'denied');
          return elicitationHookReply('decline');
        }
        if (current?.status === 'expired') {
          await markMcpElicitationResult(result.approval.id, 'not_received');
          return elicitationHookReply('cancel');
        }
        if (clock().getTime() >= deadline) {
          const settled = await expireMcpElicitation(
            result.approval.id,
            'timeout',
          );
          if (settled.active && settled.status === 'approved') {
            await markMcpElicitationResult(result.approval.id, 'approved');
            return elicitationHookReply('accept', form?.ok ? form.content : {});
          }
          if (settled.active && settled.status === 'denied') {
            await markMcpElicitationResult(result.approval.id, 'denied');
            return elicitationHookReply('decline');
          }
          if (settled.active && settled.status === 'pending') {
            await mcpElicitationWait(
              Math.min(
                MCP_ELICITATION_POLL,
                Math.max(1, deadline - clock().getTime()),
              ),
            );
            continue;
          }
          return elicitationHookReply('cancel');
        }
        await mcpElicitationWait(
          Math.min(
            MCP_ELICITATION_POLL,
            Math.max(1, deadline - clock().getTime()),
          ),
        );
      }
    } finally {
      liveMcpElicitations.delete(live.id);
    }
  }

  async function markMcpElicitationResult(
    approvalId: string,
    outcome: 'approved' | 'denied' | 'not_received',
  ) {
    const marker =
      outcome === 'denied'
        ? MCP_ELICITATION_REPORTED.denied
        : outcome === 'not_received'
          ? MCP_ELICITATION_REPORTED.notReceived
          : MCP_ELICITATION_REPORTED.approved;
    const status =
      outcome === 'approved'
        ? 'approved'
        : outcome === 'denied'
          ? 'denied'
          : 'expired';
    await db
      .update(schema.approvals)
      .set({
        systemReason: marker,
        ...(outcome === 'not_received'
          ? { reason: MCP_ELICITATION_REASONS.notReceived }
          : {}),
      })
      .where(
        and(
          eq(schema.approvals.id, approvalId),
          eq(schema.approvals.toolName, MCP_ELICITATION_APPROVAL_TYPE),
          eq(schema.approvals.status, status),
        ),
      );
  }

  async function expireMcpElicitation(
    approvalId: string,
    cause: 'timeout' | 'inactive',
  ) {
    const settled = await db.transaction(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.id, approvalId),
            eq(schema.approvals.toolName, MCP_ELICITATION_APPROVAL_TYPE),
          ),
        );
      if (!candidate) return { active: false, status: 'missing' as const };
      await lockRun(tx, candidate.runId);
      const [run] = await tx
        .select({
          status: schema.agentRuns.status,
          turnSeq: schema.agentRuns.turnSeq,
        })
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, candidate.runId));
      const input = asRecord(candidate.input);
      const active = run?.status === 'running' && run.turnSeq === input.turnSeq;
      if (cause === 'timeout' && active && candidate.expiresAt > clock())
        return { active: true, status: candidate.status as ApprovalStatus };
      if (candidate.status !== 'pending')
        return { active, status: candidate.status as ApprovalStatus };
      const [expired] = await tx
        .update(schema.approvals)
        .set({
          status: 'expired',
          reason: MCP_ELICITATION_REASONS.notReceived,
          systemReason: MCP_ELICITATION_REPORTED.notReceived,
        })
        .where(
          and(
            eq(schema.approvals.id, approvalId),
            eq(schema.approvals.toolName, MCP_ELICITATION_APPROVAL_TYPE),
            eq(schema.approvals.status, 'pending'),
            ...(cause === 'timeout'
              ? [lte(schema.approvals.expiresAt, clock())]
              : []),
          ),
        )
        .returning();
      if (expired)
        return {
          active,
          status: 'expired' as const,
          row: expired,
        };
      const [current] = await tx
        .select({ status: schema.approvals.status })
        .from(schema.approvals)
        .where(eq(schema.approvals.id, approvalId));
      return {
        active,
        status: (current?.status ?? 'missing') as ApprovalStatus | 'missing',
      };
    });
    if (settled.row) {
      const approval = await approvalDTO(db, settled.row);
      await events.publish({
        type: 'approval.updated',
        orgId: settled.row.orgId,
        channelId: settled.row.channelId,
        taskId: approval.taskId,
        approval,
      });
    }
    return settled;
  }

  async function mcpElicitationResult(ctx: TurnCtx, rawInput: unknown) {
    const input = asRecord(rawInput);
    const toolName = strictText(input.tool_name, 300);
    const match = /^mcp__([A-Za-z0-9][A-Za-z0-9.-]{0,99})__(.+)$/.exec(
      toolName,
    );
    let additionalContext: string | null = null;
    const serverName = match?.[1];
    if (
      input.hook_event_name === 'PostToolUse' &&
      serverName &&
      serverName.toLowerCase() !== 'yard' &&
      ctx.mcpServers?.some((server) => server.name === serverName)
    ) {
      const toolUseId = validHookId(input.tool_use_id);
      const elicitationId = validHookId(input.elicitation_id);
      const consumed = await db.transaction(async (tx) => {
        await lockRun(tx, ctx.runId);
        const rows = await tx
          .select()
          .from(schema.approvals)
          .where(
            and(
              eq(schema.approvals.runId, ctx.runId),
              eq(schema.approvals.toolName, MCP_ELICITATION_APPROVAL_TYPE),
              inArray(schema.approvals.systemReason, [
                MCP_ELICITATION_REPORTED.denied,
                MCP_ELICITATION_REPORTED.notReceived,
              ]),
            ),
          )
          .orderBy(desc(schema.approvals.createdAt), desc(schema.approvals.id));
        const sameServer = rows.filter((row) => {
          const data = asRecord(row.input);
          return data.serverName === serverName && data.turnSeq === ctx.turnSeq;
        });
        const hasStoredToolUseId = sameServer.some((row) =>
          validHookId(asRecord(row.input).toolUseId),
        );
        const hasStoredElicitationId = sameServer.some((row) =>
          validHookId(asRecord(row.input).elicitationId),
        );
        const byToolUse = Boolean(toolUseId) && hasStoredToolUseId;
        const byElicitation =
          !byToolUse && Boolean(elicitationId) && hasStoredElicitationId;
        const candidates = byToolUse
          ? sameServer.filter(
              (row) => validHookId(asRecord(row.input).toolUseId) === toolUseId,
            )
          : byElicitation
            ? sameServer.filter(
                (row) =>
                  validHookId(asRecord(row.input).elicitationId) ===
                  elicitationId,
              )
            : sameServer;
        if (!candidates.length) return null;
        if (!byToolUse && !byElicitation) {
          // Sem vínculo confiável o resultado pode ser de outra chamada: não consome, e o aviso é condicional.
          const outcomes = new Set(candidates.map((row) => row.systemReason));
          if (outcomes.size > 1) return { kind: 'ambiguous' as const };
          return {
            kind: outcomes.has(MCP_ELICITATION_REPORTED.denied)
              ? ('maybeDenied' as const)
              : ('maybeNotReceived' as const),
          };
        }
        const ids = candidates.map((row) => row.id);
        const claimed = await tx
          .update(schema.approvals)
          .set({ systemReason: MCP_ELICITATION_REPORTED.reported })
          .where(
            and(
              inArray(schema.approvals.id, ids),
              eq(schema.approvals.toolName, MCP_ELICITATION_APPROVAL_TYPE),
              inArray(schema.approvals.systemReason, [
                MCP_ELICITATION_REPORTED.denied,
                MCP_ELICITATION_REPORTED.notReceived,
              ]),
            ),
          )
          .returning({ id: schema.approvals.id });
        if (claimed.length > 1) return { kind: 'ambiguous' as const };
        if (claimed.length !== 1) return null;
        if (candidates.length !== 1 || claimed[0]?.id !== candidates[0]?.id)
          return { kind: 'ambiguous' as const };
        return {
          kind:
            candidates[0]?.systemReason === MCP_ELICITATION_REPORTED.denied
              ? ('denied' as const)
              : ('notReceived' as const),
        };
      });
      additionalContext =
        consumed?.kind === 'denied'
          ? 'The person explicitly denied this MCP confirmation in Agents Yard. Report that decision and do not retry automatically.'
          : consumed?.kind === 'notReceived'
            ? 'The MCP confirmation did not receive a response from the person in Agents Yard. Do not say the person declined it and do not retry automatically.'
            : consumed?.kind === 'maybeDenied'
              ? 'Only if this tool result says the confirmation was declined or canceled: the person denied a confirmation from this connector in this turn, possibly for another call. Report what the connector said, do not state who declined it, and do not retry automatically. Otherwise ignore this note.'
              : consumed?.kind === 'maybeNotReceived'
                ? 'Only if this tool result says the confirmation was declined or canceled: a confirmation from this connector got no response in this turn, possibly for another call. Do not say the person declined it and do not retry automatically. Otherwise ignore this note.'
                : consumed?.kind === 'ambiguous'
                  ? 'An MCP confirmation result is available, but it could not be correlated with one request. Do not claim that the person denied it; report only the connector result and do not retry automatically.'
                  : null;
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        ...(additionalContext ? { additionalContext } : {}),
      },
    };
  }

  async function isWorkspaceBot(ctx: TurnCtx) {
    const [agent] = await db
      .select({ role: schema.agents.role })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, ctx.agentId),
          eq(schema.agents.orgId, ctx.orgId),
        ),
      );
    return agent?.role === 'workspace_bot';
  }

  async function callWorkflowDraftTool(
    ctx: TurnCtx,
    name: WorkflowDraftToolName,
    input: unknown,
  ) {
    const [run] = await db
      .select({
        reason: schema.agentRuns.reason,
        status: schema.agentRuns.status,
      })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.agentRuns.agentId, ctx.agentId),
        ),
      );
    if (
      !run ||
      run.reason === 'verify' ||
      run.status !== 'running' ||
      !(await isWorkspaceBot(ctx))
    )
      return {
        content: 'Só o bot do workspace monta workflows por conversa.',
        isError: true,
      };
    return runWorkflowDraftTool(db, ctx, name, input);
  }

  async function listTools(ctx: TurnCtx): Promise<ToolDef[]> {
    const [run] = await db
      .select({
        reason: schema.agentRuns.reason,
        taskId: schema.agentRuns.taskId,
        triggerMessageId: schema.agentRuns.triggerMessageId,
      })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.agentRuns.agentId, ctx.agentId),
        ),
      );
    const tools: ToolDef[] = [
      {
        name: 'ask_user',
        description: 'Faça uma pergunta à pessoa que iniciou esta execução.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['question'],
          properties: {
            question: { type: 'string', minLength: 1, maxLength: 4000 },
            options: {
              type: 'array',
              maxItems: 6,
              items: { type: 'string', maxLength: 200 },
            },
          },
        },
      },
      {
        name: 'stay_silent',
        description: 'Conclua sem enviar uma resposta para a conversa.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
        },
      },
      {
        name: 'delegate',
        description:
          'Peça a outro agente do canal para executar uma tarefa; você receberá o resultado antes de continuar.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['agent', 'task'],
          properties: {
            agent: { type: 'string', minLength: 2, maxLength: 32 },
            task: { type: 'string', minLength: 1, maxLength: 4000 },
          },
        },
      },
      {
        name: 'create_task',
        description:
          'Crie uma tarefa para um agente, um time (team:<nome>) ou uma pessoa (member:<id>).',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['title', 'criteria', 'assignee'],
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 200 },
            description: { type: 'string', maxLength: 20000 },
            criteria: {
              type: 'array',
              minItems: 1,
              maxItems: 20,
              items: { type: 'string', minLength: 1, maxLength: 500 },
            },
            assignee: { type: 'string', minLength: 2, maxLength: 80 },
            verifier: { type: 'string', minLength: 2, maxLength: 32 },
          },
        },
      },
    ];
    tools.push({
      name: 'recall',
      description:
        'Busque por significado no histórico deste canal, nas suas regras e memória e na memória dos seus times. Use quando precisar de algo dito antes que não está no contexto; devolve poucos trechos curtos.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['query'],
        properties: {
          query: { type: 'string', minLength: 2, maxLength: 500 },
          limit: { type: 'integer', minimum: 1, maximum: 8 },
        },
      },
    });
    // WhatsApp (GUI-54, R9): só com alguma conversa liberada pelo dono. Leitura também quando o
    // próprio dono pediu (GUI-55, R3).
    if (run && run.reason !== 'verify') {
      if (await orgHasWhatsappAgentAccess(db, ctx.orgId))
        tools.push(...WHATSAPP_TOOL_DEFS);
      else if (
        (await ownerAskedRun(ctx)) &&
        (await orgHasWhatsappConversations(db, ctx.orgId))
      )
        tools.push(
          ...WHATSAPP_TOOL_DEFS.filter(
            (tool) =>
              tool.name === 'whatsapp_read_conversation' ||
              tool.name === 'whatsapp_search',
          ),
        );
    }
    // Workflow por conversa (GUI-61, R1): só o bot do workspace, nunca em verify.
    if (run && run.reason !== 'verify' && (await isWorkspaceBot(ctx)))
      tools.push(...WORKFLOW_DRAFT_TOOL_DEFS);
    if (run && run.reason !== 'verify') {
      tools.push({
        name: 'update_memory',
        description:
          'Atualize a memória persistente deste agente, só com comportamento e preferências (tom, formato, o que perguntar ou não repetir). Dados que crescem ou são pessoais, financeiros, listas e históricos vão para records_*, nunca para a memória.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['mode', 'text'],
          properties: {
            mode: { type: 'string', enum: ['append', 'replace'] },
            text: { type: 'string', maxLength: 8000 },
          },
        },
      });
      tools.push(
        {
          name: 'records_define',
          description:
            'Crie uma coleção de registros deste agente com campos tipados (text, number, date AAAA-MM-DD, boolean, enum com values). Use para dados que crescem: renda, contas, lançamentos, aportes, orçamento.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['collection', 'fields'],
            properties: {
              collection: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,39}$' },
              fields: {
                type: 'array',
                minItems: 1,
                maxItems: 30,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['name', 'type'],
                  properties: {
                    name: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,39}$' },
                    type: {
                      type: 'string',
                      enum: ['text', 'number', 'date', 'boolean', 'enum'],
                    },
                    required: { type: 'boolean' },
                    values: {
                      type: 'array',
                      maxItems: 50,
                      items: { type: 'string', maxLength: 80 },
                    },
                  },
                },
              },
            },
          },
        },
        {
          name: 'records_insert',
          description: 'Insira um registro em uma coleção deste agente.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['collection', 'data'],
            properties: {
              collection: { type: 'string' },
              data: { type: 'object' },
            },
          },
        },
        {
          name: 'records_update',
          description:
            'Altere campos de um registro (mesclados aos existentes).',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['collection', 'id', 'data'],
            properties: {
              collection: { type: 'string' },
              id: { type: 'string' },
              data: { type: 'object' },
            },
          },
        },
        {
          name: 'records_delete',
          description: 'Apague um registro (exclusão lógica).',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['collection', 'id'],
            properties: {
              collection: { type: 'string' },
              id: { type: 'string' },
            },
          },
        },
        {
          name: 'records_query',
          description:
            'Consulte registros: filters (eq, neq, gt, gte, lt, lte, contains), dateField com from/to inclusivos (AAAA-MM-DD), orderBy/dir, limit (até 500) e aggregate (count, sum, avg, min, max, com groupBy opcional). Agregue aqui, não some de cabeça.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['collection'],
            properties: {
              collection: { type: 'string' },
              filters: {
                type: 'array',
                maxItems: 10,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['field', 'op', 'value'],
                  properties: {
                    field: { type: 'string' },
                    op: {
                      type: 'string',
                      enum: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains'],
                    },
                    value: {},
                  },
                },
              },
              dateField: { type: 'string' },
              from: { type: 'string' },
              to: { type: 'string' },
              orderBy: { type: 'string' },
              dir: { type: 'string', enum: ['asc', 'desc'] },
              limit: { type: 'integer', minimum: 1, maximum: 500 },
              aggregate: {
                type: 'object',
                additionalProperties: false,
                required: ['op'],
                properties: {
                  op: {
                    type: 'string',
                    enum: ['count', 'sum', 'avg', 'min', 'max'],
                  },
                  field: { type: 'string' },
                  groupBy: { type: 'string' },
                },
              },
            },
          },
        },
      );
      const [trigger] = run.triggerMessageId
        ? await db
            .select({
              authorKind: schema.messages.authorKind,
              authorMemberId: schema.messages.authorMemberId,
            })
            .from(schema.messages)
            .where(
              and(
                eq(schema.messages.id, run.triggerMessageId),
                eq(schema.messages.orgId, ctx.orgId),
              ),
            )
        : [];
      if (run && run.reason !== 'verify')
        tools.push({
          name: 'update_goal',
          description:
            'Atualize o progresso (0 a 100) ou marque como concluído (status done) um objetivo deste agente, quando avançar de fato neste run. Não altera o texto do objetivo.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['goalId'],
            properties: {
              goalId: { type: 'string', maxLength: 80 },
              progress: { type: 'integer', minimum: 0, maximum: 100 },
              status: { type: 'string', enum: ['active', 'done'] },
            },
          },
        });
      const humanConversation =
        ['mention', 'dm', 'chief'].includes(run.reason) &&
        trigger?.authorKind === 'member' &&
        Boolean(trigger.authorMemberId);
      if (humanConversation)
        tools.push({
          name: 'add_rule',
          description:
            'Peça aprovação humana para salvar uma regra permanente para este agente.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['text'],
            properties: {
              text: { type: 'string', minLength: 1, maxLength: 500 },
            },
          },
        });
      const agentTeams = await db
        .select({ id: schema.teams.id })
        .from(schema.teams)
        .leftJoin(
          schema.teamMembers,
          and(
            eq(schema.teamMembers.teamId, schema.teams.id),
            eq(schema.teamMembers.agentId, ctx.agentId),
          ),
        )
        .where(
          and(
            eq(schema.teams.orgId, ctx.orgId),
            isNull(schema.teams.deletedAt),
            or(
              eq(schema.teamMembers.agentId, ctx.agentId),
              eq(schema.teams.leaderAgentId, ctx.agentId),
            ),
          ),
        );
      if (agentTeams.length > 0)
        tools.push({
          name: 'update_team_memory',
          description:
            'Atualize a memória compartilhada de um time ao qual você pertence; informe team se houver mais de uma opção.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['mode', 'text'],
            properties: {
              mode: { type: 'string', enum: ['append', 'replace'] },
              text: { type: 'string', maxLength: 8000 },
              team: { type: 'string', minLength: 1 },
            },
          },
        });
    }
    if (run && run.reason !== 'verify') {
      const [flags] = await db
        .select({
          browserEnabled: schema.agents.browserEnabled,
          desktopEnabled: schema.agents.desktopEnabled,
        })
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.id, ctx.agentId),
            eq(schema.agents.orgId, ctx.orgId),
          ),
        );
      if (flags?.browserEnabled || flags?.desktopEnabled)
        tools.push({
          name: 'request_human_help',
          description:
            'Peça ajuda a uma pessoa (login, captcha). Retorna na hora; encerre o turno e aguarde.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['motivo'],
            properties: {
              motivo: { type: 'string', minLength: 1, maxLength: 500 },
            },
          },
        });
      if (flags?.desktopEnabled)
        tools.push({
          name: 'desktop_request_session',
          description:
            'Peça aprovação do dono para controlar o desktop; sem sessão aprovada as ferramentas desktop_* recusam.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['motivo'],
            properties: {
              motivo: { type: 'string', minLength: 1, maxLength: 500 },
            },
          },
        });
    }
    if (run?.taskId && run.reason === 'task')
      tools.push(
        {
          name: 'complete_task',
          description:
            'Envie resumo e evidência para cada critério da tarefa atual.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['summary', 'evidence'],
            properties: {
              summary: { type: 'string', minLength: 1, maxLength: 4000 },
              evidence: {
                type: 'array',
                minItems: 1,
                maxItems: 20,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['criterionId', 'text'],
                  properties: {
                    criterionId: { type: 'string' },
                    text: { type: 'string', minLength: 1, maxLength: 4000 },
                  },
                },
              },
            },
          },
        },
        {
          name: 'report_blocker',
          description:
            'Marque a tarefa como impedida e informe o que precisa para avançar. Esperar por uma subtarefa irmã é válido; o líder receberá um aviso e poderá retomar você quando a dependência terminar.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['reason', 'needs'],
            properties: {
              reason: { type: 'string', minLength: 1, maxLength: 4000 },
              needs: { type: 'string', minLength: 1, maxLength: 4000 },
            },
          },
        },
        {
          name: 'resume_task',
          description:
            'Retome uma subtarefa impedida por um agente quando a dependência estiver satisfeita.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['taskId', 'note'],
            properties: {
              taskId: { type: 'string', minLength: 1 },
              note: { type: 'string', maxLength: 4000 },
            },
          },
        },
      );
    if (run?.taskId && run.reason === 'task') {
      const [reviewTask] = await db
        .select({ parentTaskId: schema.tasks.parentTaskId })
        .from(schema.tasks)
        .where(eq(schema.tasks.id, run.taskId));
      if (reviewTask?.parentTaskId)
        tools.push({
          name: 'submit_review',
          description:
            'Registre o veredito formal desta subtarefa de revisão. Em changes_requested, liste apontamentos acionáveis.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['verdict', 'findings'],
            properties: {
              verdict: {
                type: 'string',
                enum: ['approved', 'changes_requested'],
              },
              findings: {
                type: 'array',
                maxItems: 20,
                items: { type: 'string', minLength: 1, maxLength: 2000 },
              },
            },
          },
        });
    }
    if (run?.taskId && run.reason === 'verify')
      tools.push(
        {
          name: 'approve_task',
          description:
            'Aprove a tarefa depois de verificar todos os critérios.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: { note: { type: 'string', maxLength: 4000 } },
          },
        },
        {
          name: 'reject_task',
          description:
            'Reprove a tarefa informando motivo e critérios não atendidos.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['reason', 'failed'],
            properties: {
              reason: { type: 'string', minLength: 1, maxLength: 4000 },
              failed: {
                type: 'array',
                minItems: 1,
                maxItems: 20,
                items: { type: 'string' },
              },
            },
          },
        },
      );
    if (
      run &&
      ['mention', 'chief', 'handoff', 'dm', 'message', 'task'].includes(
        run.reason,
      )
    )
      tools.push({
        name: 'send_message',
        description:
          'Envie uma mensagem a um canal, agente ou pessoa; use mentions para acionar agentes em um canal.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['to', 'text'],
          properties: {
            to: { type: 'string', minLength: 2, maxLength: 256 },
            text: { type: 'string', minLength: 1, maxLength: 4000 },
            mentions: {
              type: 'array',
              maxItems: 20,
              items: { type: 'string', pattern: '^[a-z0-9_]{2,32}$' },
            },
          },
        },
      });
    if (
      run &&
      ctx.channelId &&
      !run.taskId &&
      ['mention', 'chief', 'handoff', 'dm', 'message'].includes(run.reason)
    )
      tools.push({
        name: 'start_conversation',
        description:
          'Inicie uma conversa entre agentes do canal sobre um tema; o sistema passa a vez entre os participantes até o teto de rodadas.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['participants', 'topic'],
          properties: {
            participants: {
              type: 'array',
              minItems: 1,
              maxItems: CONVERSATION_MAX_PARTICIPANTS,
              items: { type: 'string', pattern: '^[a-z0-9_]{2,32}$' },
            },
            topic: { type: 'string', minLength: 1, maxLength: 500 },
            objective: { type: 'string', maxLength: 1000 },
            max_rounds: { type: 'integer', minimum: 2, maximum: 20 },
          },
        },
      });
    if (run && run.reason === 'conversation') {
      const [turn] = await db
        .select({ id: schema.conversationTurns.id })
        .from(schema.conversationTurns)
        .where(eq(schema.conversationTurns.runId, ctx.runId));
      if (turn)
        tools.push({
          name: 'conversation_control',
          description:
            'Controle da conversa entre agentes: escolha quem fala em seguida (next), encerre quando o objetivo foi cumprido (end) e atualize o resumo (summary). Depois escreva sua fala como texto final.',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              next: { type: 'string', pattern: '^[a-z0-9_]{2,32}$' },
              end: { type: 'boolean' },
              end_reason: { type: 'string', maxLength: 300 },
              summary: { type: 'string', minLength: 1, maxLength: 1500 },
            },
          },
        });
    }
    return tools;
  }

  async function recordTaskAction(
    ctx: TurnCtx,
    action: string,
    taskId: string | null,
  ) {
    await db.transaction(async (tx) => {
      if (taskId)
        await tx.execute(
          sql`select id from tasks where id = ${taskId} for update`,
        );
      await lockRun(tx, ctx.runId);
      await tx.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId: ctx.orgId,
        runId: ctx.runId,
        seq: await nextStepSeq(tx, ctx.runId),
        kind: 'task',
        data: { action, taskId, turnSeq: ctx.turnSeq },
        createdAt: clock(),
      });
    });
  }

  async function permission(
    ctx: TurnCtx,
    req: {
      tool: string;
      input: unknown;
      workdir: string;
      home: string;
      sessionSkillsRoot?: string;
    },
  ) {
    if (req.tool === MCP_ELICITATION_APPROVAL_TYPE)
      return {
        behavior: 'deny' as const,
        message:
          'Esse tipo de aprovação é reservado ao hook autenticado do runner.',
      };
    if (
      req.tool.includes('\0') ||
      req.workdir.includes('\0') ||
      req.home.includes('\0') ||
      containsNul(req.input) ||
      !validPermissionInput(req.tool, req.input)
    )
      return { behavior: 'deny' as const, message: 'Entrada inválida.' };
    // Modo ensaio (GUI-53, R2/R3): escrita não roda, nem em YOLO; MCP sem classificação conta como escrita.
    if (classifyRehearsalTool(req.tool, req.input) === 'write') {
      const rehearsal = await rehearsalContextForRun(db, ctx.orgId, ctx.runId);
      if (rehearsal) {
        const summary = summarizeRehearsalWrite(req.tool, req.input);
        await recordRehearsalWrite(db, {
          orgId: ctx.orgId,
          source: 'tool',
          tool: req.tool,
          input: req.input,
          summary,
          taskId: rehearsal.taskId,
          workflowRunId: rehearsal.workflowRunId,
          agentRunId: ctx.runId,
          agentId: ctx.agentId,
        });
        return {
          behavior: 'deny' as const,
          message: `${REHEARSAL_NOTICE} (${summary})`,
        };
      }
    }
    // Modo YOLO (só o dono liga): o agente executa tudo sem aprovação. Não vale para runs de
    // verificação. Bloqueios de sistema do Bash (sudo, shutdown, reboot etc.) continuam valendo.
    {
      const [[yoloAgent], [yoloRun]] = await Promise.all([
        db
          .select({ yolo: schema.agents.yolo })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.id, ctx.agentId),
              eq(schema.agents.orgId, ctx.orgId),
              isNull(schema.agents.deletedAt),
            ),
          ),
        db
          .select({
            reason: schema.agentRuns.reason,
            status: schema.agentRuns.status,
            agentId: schema.agentRuns.agentId,
          })
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.id, ctx.runId),
              eq(schema.agentRuns.orgId, ctx.orgId),
              eq(schema.agentRuns.turnSeq, ctx.turnSeq),
            ),
          ),
      ]);
      if (
        yoloAgent?.yolo === true &&
        yoloRun?.status === 'running' &&
        yoloRun.agentId === ctx.agentId &&
        yoloRun.reason !== 'verify'
      ) {
        if (req.tool === 'Bash') {
          const hardDeny = evaluate(
            'Bash',
            { ...asRecord(req.input), dangerouslyDisableSandbox: true },
            req.workdir,
            req.home,
          );
          if (hardDeny.decision === 'deny')
            return { behavior: 'deny' as const, message: hardDeny.message };
        }
        return { behavior: 'allow' as const, updatedInput: req.input };
      }
    }
    if (req.tool === 'Bash' && ctx.trustedCliCommands?.length) {
      const input = asRecord(req.input);
      const command = typeof input.command === 'string' ? input.command : '';
      const segments = isTrustedCommandSequence(
        command,
        ctx.trustedCliCommands,
        req.workdir,
        req.home,
        ctx.trustedCliPresetKeys,
      );
      if (segments) {
        const [[agent], [run]] = await Promise.all([
          db
            .select({ tools: schema.agents.tools })
            .from(schema.agents)
            .where(
              and(
                eq(schema.agents.id, ctx.agentId),
                eq(schema.agents.orgId, ctx.orgId),
              ),
            ),
          db
            .select({
              reason: schema.agentRuns.reason,
              status: schema.agentRuns.status,
              agentId: schema.agentRuns.agentId,
            })
            .from(schema.agentRuns)
            .where(
              and(
                eq(schema.agentRuns.id, ctx.runId),
                eq(schema.agentRuns.orgId, ctx.orgId),
                eq(schema.agentRuns.turnSeq, ctx.turnSeq),
              ),
            ),
        ]);
        if (
          run?.status === 'running' &&
          run.agentId === ctx.agentId &&
          run.reason !== 'verify' &&
          (agent?.tools ?? []).includes('Bash')
        )
          return {
            behavior: 'allow' as const,
            updatedInput: { ...input, dangerouslyDisableSandbox: false },
          };
      }
      const firstWord = /^\s*([A-Za-z0-9_.-]+)/.exec(command)?.[1];
      if (firstWord && ctx.trustedCliCommands.includes(firstWord)) {
        const hardDeny = evaluate(
          'Bash',
          { ...asRecord(req.input), dangerouslyDisableSandbox: true },
          req.workdir,
          req.home,
        );
        if (hardDeny.decision === 'deny')
          return { behavior: 'deny' as const, message: hardDeny.message };
        const base = evaluate(req.tool, req.input, req.workdir, req.home);
        if (base.decision === 'deny')
          return { behavior: 'deny' as const, message: base.message };
        return createApproval(
          ctx,
          req.tool,
          req.input,
          {
            ...base,
            decision: 'ask',
            title: `Aprovar comando CLI: ${command}`,
            detail: command,
            message: `A CLI confiável exige aprovação para este subcomando, flag ou argumento: ${command}`,
          },
          cliApprovalHash(
            command,
            ctx.cliCommands ?? ctx.trustedCliCommands,
            req.tool,
          ),
          req.workdir,
        );
      }
    }
    if (
      req.tool.startsWith('mcp__') &&
      !/^mcp__([A-Za-z0-9][A-Za-z0-9.-]*)__(.+)$/.test(req.tool)
    )
      return {
        behavior: 'deny' as const,
        message: 'Nome de ferramenta MCP inválido.',
      };
    const externalMcp = /^mcp__([A-Za-z0-9][A-Za-z0-9.-]*)__(.+)$/.exec(
      req.tool,
    );
    if (externalMcp) {
      const serverName = externalMcp[1] ?? '';
      const [run] = await db
        .select({
          reason: schema.agentRuns.reason,
          status: schema.agentRuns.status,
          agentId: schema.agentRuns.agentId,
        })
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.turnSeq, ctx.turnSeq),
          ),
        );
      if (run?.reason === 'verify')
        return {
          behavior: 'deny' as const,
          message: 'Execuções verify não podem usar MCP externo.',
        };
      if (
        run?.status === 'running' &&
        run.agentId === ctx.agentId &&
        serverName !== 'yard' &&
        ctx.trustedMcpServers?.some((server) => server.name === serverName)
      )
        return { behavior: 'allow' as const, updatedInput: req.input };
      const evaluation = {
        decision: 'ask' as const,
        title: `Usar ferramenta MCP: ${serverName}`,
        detail: req.tool,
        message: 'Ferramentas MCP externas precisam de aprovação.',
        target: req.input,
      };
      return createApproval(
        ctx,
        req.tool,
        req.input,
        evaluation,
        actionHash(req.tool, evaluation.target),
        req.workdir,
      );
    }
    if (!validPermissionInput(req.tool, req.input))
      return {
        behavior: 'deny' as const,
        message: `Entrada inválida para ${req.tool}. Envie os campos obrigatórios ou escolha uma ferramenta disponível.`,
      };
    if (req.tool === 'WebFetch' || req.tool === 'WebSearch') {
      const [[agent], [run]] = await Promise.all([
        db
          .select({ tools: schema.agents.tools })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.id, ctx.agentId),
              eq(schema.agents.orgId, ctx.orgId),
            ),
          ),
        db
          .select({ reason: schema.agentRuns.reason })
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.id, ctx.runId),
              eq(schema.agentRuns.orgId, ctx.orgId),
              eq(schema.agentRuns.turnSeq, ctx.turnSeq),
            ),
          ),
      ]);
      if (
        run?.reason !== 'verify' &&
        (agent?.tools ?? []).includes(req.tool as never)
      )
        return { behavior: 'allow' as const, updatedInput: req.input };
      return {
        behavior: 'deny' as const,
        message: `A ferramenta ${req.tool} não está habilitada neste turno.`,
      };
    }
    const readOnlyPaths: string[] = [];
    let sharedPaths: string[] = [];
    const pathParts = resolve(req.workdir).split('/');
    const orgsIndex = pathParts.lastIndexOf('orgs');
    const runnerHome =
      orgsIndex >= 0
        ? pathParts.slice(0, orgsIndex).join('/') || '/'
        : resolve(req.home, '.agents-yard-runner');
    const orgRoot = resolve(runnerHome, 'orgs', ctx.orgId);
    const ownRoot = resolve(orgRoot, 'agents', ctx.agentId);
    sharedPaths.push(resolve(orgRoot, 'workspace'), ownRoot);
    let isVerify = false;
    const memberships = await db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .leftJoin(
        schema.teamMembers,
        and(
          eq(schema.teamMembers.teamId, schema.teams.id),
          eq(schema.teamMembers.agentId, ctx.agentId),
        ),
      )
      .where(
        and(
          eq(schema.teams.orgId, ctx.orgId),
          isNull(schema.teams.deletedAt),
          or(
            eq(schema.teamMembers.agentId, ctx.agentId),
            eq(schema.teams.leaderAgentId, ctx.agentId),
          ),
        ),
      );
    sharedPaths.push(
      ...memberships.map(({ id }) => resolve(orgRoot, 'teams', id)),
    );
    if (
      [
        'Read',
        'Glob',
        'Grep',
        'Write',
        'Edit',
        'NotebookEdit',
        'Bash',
      ].includes(req.tool)
    ) {
      const teamLeader = alias(schema.agents, 'task_team_leader');
      const [run] = await db
        .select({
          reason: schema.agentRuns.reason,
          taskId: schema.agentRuns.taskId,
          rootTaskId: schema.tasks.rootTaskId,
          assigneeTeamId: schema.tasks.assigneeTeamId,
          runStatus: schema.agentRuns.status,
          turnSeq: schema.agentRuns.turnSeq,
          taskStatus: schema.tasks.status,
          assigneeId: sql<
            string | null
          >`coalesce(${schema.agents.id}, ${teamLeader.id})`,
          assigneeHandle: sql<
            string | null
          >`coalesce(${schema.agents.handle}, ${teamLeader.handle})`,
        })
        .from(schema.agentRuns)
        .innerJoin(schema.tasks, eq(schema.tasks.id, schema.agentRuns.taskId))
        .leftJoin(
          schema.agents,
          eq(schema.agents.id, schema.tasks.assigneeAgentId),
        )
        .leftJoin(
          schema.teams,
          eq(schema.teams.id, schema.tasks.assigneeTeamId),
        )
        .leftJoin(teamLeader, eq(teamLeader.id, schema.teams.leaderAgentId))
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            eq(schema.agentRuns.taskId, schema.tasks.id),
            eq(schema.agentRuns.status, 'running'),
            eq(schema.agentRuns.turnSeq, ctx.turnSeq),
          ),
        );
      if (
        (run?.reason === 'verify' || run?.reason === 'task') &&
        run.taskId &&
        run.runStatus === 'running' &&
        run.turnSeq === ctx.turnSeq &&
        ((run.reason === 'task' && run.taskStatus === 'in_progress') ||
          (run.reason === 'verify' && run.taskStatus === 'in_review'))
      ) {
        isVerify = run.reason === 'verify';
        const rootTaskId = run.rootTaskId ?? run.taskId;
        const sharedPath = resolve(
          runnerHome,
          'tasks',
          rootTaskId.slice(0, 12),
        );
        if (run.reason === 'verify') sharedPaths = [];
        if (run.reason === 'task') {
          const tree = await db
            .select({
              assigneeKind: schema.tasks.assigneeKind,
              assigneeAgentId: schema.tasks.assigneeAgentId,
              assigneeTeamId: schema.tasks.assigneeTeamId,
            })
            .from(schema.tasks)
            .where(
              and(
                eq(schema.tasks.orgId, ctx.orgId),
                or(
                  eq(schema.tasks.id, rootTaskId),
                  eq(schema.tasks.rootTaskId, rootTaskId),
                ),
              ),
            );
          const assignedDirectly = tree.some(
            (task) => task.assigneeAgentId === ctx.agentId,
          );
          const teamIds = tree.flatMap((task) =>
            task.assigneeKind === 'team' && task.assigneeTeamId
              ? [task.assigneeTeamId]
              : [],
          );
          const [teamMembership] = teamIds.length
            ? await db
                .select({ teamId: schema.teamMembers.teamId })
                .from(schema.teamMembers)
                .where(
                  and(
                    eq(schema.teamMembers.agentId, ctx.agentId),
                    inArray(schema.teamMembers.teamId, teamIds),
                  ),
                )
                .limit(1)
            : [];
          if (assignedDirectly || teamMembership) sharedPaths.push(sharedPath);
        }
        if (run.reason === 'verify') {
          sharedPaths = [];
          const [treeRoot] = run.rootTaskId
            ? await db
                .select({ assigneeTeamId: schema.tasks.assigneeTeamId })
                .from(schema.tasks)
                .where(
                  and(
                    eq(schema.tasks.id, run.rootTaskId),
                    eq(schema.tasks.orgId, ctx.orgId),
                  ),
                )
            : [];
          if (run.assigneeId)
            readOnlyPaths.push(resolve(orgRoot, 'agents', run.assigneeId));
          if (run.assigneeTeamId)
            readOnlyPaths.push(resolve(orgRoot, 'teams', run.assigneeTeamId));
          if (treeRoot?.assigneeTeamId)
            readOnlyPaths.push(
              resolve(orgRoot, 'teams', treeRoot.assigneeTeamId),
            );
          readOnlyPaths.push(sharedPath);
        }
      }
    }
    if (isVerify) sharedPaths = [];
    const evaluation = evaluate(req.tool, req.input, req.workdir, req.home, {
      readOnlyPaths,
      sharedPaths,
      runnerHome,
      ...(req.sessionSkillsRoot
        ? { sessionSkillsRoot: req.sessionSkillsRoot }
        : {}),
    });
    if (evaluation.decision === 'allow')
      return { behavior: 'allow' as const, updatedInput: req.input };
    if (isVerify)
      return {
        behavior: 'deny' as const,
        message:
          'Execuções verify só podem acessar a cópia temporária fornecida.',
      };
    if (evaluation.decision === 'deny')
      return { behavior: 'deny' as const, message: evaluation.message };
    return createApproval(
      ctx,
      req.tool,
      req.input,
      evaluation,
      req.tool === 'Bash' && ctx.cliCommands
        ? cliApprovalHash(
            typeof asRecord(req.input).command === 'string'
              ? (asRecord(req.input).command as string)
              : '',
            ctx.cliCommands,
            req.tool,
          )
        : actionHash(req.tool, evaluation.target),
      req.workdir,
    );
  }

  async function authorizeCLI(
    ctx: TurnCtx,
    request: { command: string; argv: string[]; workdir: string; home: string },
  ) {
    if (
      !ctx.cliCommands?.includes(request.command) ||
      request.argv.some((arg) => arg.includes('\0')) ||
      request.workdir.includes('\0') ||
      request.home.includes('\0')
    )
      return false;
    const [[agent], [run]] = await Promise.all([
      db
        .select({ tools: schema.agents.tools })
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.id, ctx.agentId),
            eq(schema.agents.orgId, ctx.orgId),
          ),
        ),
      db
        .select({
          reason: schema.agentRuns.reason,
          status: schema.agentRuns.status,
          agentId: schema.agentRuns.agentId,
          turnSeq: schema.agentRuns.turnSeq,
        })
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
          ),
        ),
    ]);
    if (
      run?.status !== 'running' ||
      run.agentId !== ctx.agentId ||
      run.reason === 'verify' ||
      run.turnSeq !== ctx.turnSeq ||
      !(agent?.tools ?? []).includes('Bash')
    )
      return false;
    if (
      ctx.trustedCliCommands?.includes(request.command) &&
      safeTrustedCliArgs(
        [request.command, ...request.argv],
        request.workdir,
        request.home,
        ctx.trustedCliPresetKeys?.[request.command],
      )
    )
      return true;
    const now = Date.now();
    for (const [key, expiry] of cliProxyGrants)
      if (expiry <= now) cliProxyGrants.delete(key);
    clearCLIGrants(ctx.runId, ctx.turnSeq);
    const cwd = resolvePhysicalPath(resolve(request.workdir));
    if (!cwd) return false;
    const key = cliProxyGrantKey(
      ctx.runId,
      ctx.turnSeq,
      request.command,
      request.argv,
      cwd,
    );
    const expiry = cliProxyGrants.get(key);
    if (!expiry || expiry <= now) return false;
    cliProxyGrants.delete(key);
    return true;
  }

  async function callTaskTool(
    ctx: TurnCtx,
    action:
      | 'create_task'
      | 'complete_task'
      | 'report_blocker'
      | 'resume_task'
      | 'approve_task'
      | 'reject_task'
      | 'submit_review',
    input: unknown,
  ) {
    let taskId: string | null = null;
    let result: { content: string; isError: boolean };
    try {
      const data = asRecord(input);
      const [run] = await db
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            ctx.channelId
              ? eq(schema.agentRuns.channelId, ctx.channelId)
              : isNull(schema.agentRuns.channelId),
            eq(schema.agentRuns.status, 'running'),
            eq(schema.agentRuns.turnSeq, ctx.turnSeq),
          ),
        );
      if (!run)
        throw new Error('A execução não está ativa para usar esta ferramenta.');
      taskId = run.taskId;
      if (action === 'create_task') {
        const [parentTask] = run.taskId
          ? await db
              .select({ eventDepth: schema.tasks.eventDepth })
              .from(schema.tasks)
              .where(
                and(
                  eq(schema.tasks.id, run.taskId),
                  eq(schema.tasks.orgId, ctx.orgId),
                ),
              )
          : [];
        if (run.taskId && !parentTask)
          throw new Error(
            'The originating task is unavailable, so event depth cannot be established.',
          );
        const title = data.title;
        const description = data.description;
        const criteria = data.criteria;
        const assigneeTarget = data.assignee;
        const verifierHandle = data.verifier;
        if (
          typeof title !== 'string' ||
          (description !== undefined && typeof description !== 'string') ||
          !Array.isArray(criteria) ||
          criteria.some((criterion) => typeof criterion !== 'string') ||
          typeof assigneeTarget !== 'string' ||
          !assigneeTarget.trim() ||
          assigneeTarget.length > 80 ||
          (verifierHandle !== undefined &&
            (typeof verifierHandle !== 'string' ||
              !/^[a-z0-9_]{2,32}$/.test(verifierHandle)))
        )
          throw new Error('Entrada inválida para create_task.');
        let assignee:
          | {
              kind: 'agent' | 'team' | 'member';
              id: string;
              name: string;
              handle?: string;
            }
          | undefined;
        if (assigneeTarget.startsWith('team:')) {
          const name = assigneeTarget.slice('team:'.length).trim();
          const [team] = await db
            .select({ id: schema.teams.id, name: schema.teams.name })
            .from(schema.teams)
            .where(
              and(
                eq(schema.teams.orgId, ctx.orgId),
                eq(schema.teams.name, name),
                isNull(schema.teams.deletedAt),
              ),
            );
          if (team) assignee = { kind: 'team', ...team };
        } else if (assigneeTarget.startsWith('member:')) {
          const id = assigneeTarget.slice('member:'.length).trim();
          const [member] = await db
            .select({ id: schema.members.id, name: schema.user.name })
            .from(schema.members)
            .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
            .where(
              and(
                eq(schema.members.orgId, ctx.orgId),
                eq(schema.members.id, id),
              ),
            );
          if (member) assignee = { kind: 'member', ...member };
        } else if (/^[a-z0-9_]{2,32}$/.test(assigneeTarget)) {
          const [agent] = await db
            .select({
              id: schema.agents.id,
              handle: schema.agents.handle,
              name: schema.agents.name,
            })
            .from(schema.agents)
            .where(
              and(
                eq(schema.agents.orgId, ctx.orgId),
                eq(schema.agents.handle, assigneeTarget),
                isNull(schema.agents.deletedAt),
              ),
            );
          if (agent) assignee = { kind: 'agent', ...agent };
        }
        if (!assignee)
          throw new Error(
            `Não encontrei um responsável ativo para "${assigneeTarget}" nesta organização.`,
          );
        let verifierAgentId: string | undefined;
        if (typeof verifierHandle === 'string') {
          const [verifier] = await db
            .select({ id: schema.agents.id })
            .from(schema.agents)
            .where(
              and(
                eq(schema.agents.orgId, ctx.orgId),
                eq(schema.agents.handle, verifierHandle),
                isNull(schema.agents.deletedAt),
              ),
            );
          if (!verifier)
            throw new Error(
              `Não encontrei um agente ativo @${verifierHandle} nesta organização.`,
            );
          verifierAgentId = verifier.id;
        }
        const task = await createTask(
          { db, queue, events },
          {
            orgId: ctx.orgId,
            ...(run.channelId ? { originChannelId: run.channelId } : {}),
            author: { kind: 'agent', agentId: ctx.agentId },
            title,
            ...(typeof description === 'string' ? { description } : {}),
            criteria: criteria as string[],
            assignee: { kind: assignee.kind, id: assignee.id },
            ...(verifierAgentId ? { verifierAgentId } : {}),
            ...(run.taskId ? { parentTaskId: run.taskId } : {}),
            eventDepth: Math.max(run.eventDepth, parentTask?.eventDepth ?? 0),
          },
        );
        taskId = task.id;
        result = {
          content: `Tarefa criada: ${task.title} (${task.id.slice(0, 8)}) para ${task.assignee.handle ? `@${task.assignee.handle}` : task.assignee.name}.`,
          isError: false,
        };
      } else {
        if (!run.taskId)
          throw new Error('Esta execução não está vinculada a uma tarefa.');
        const taskInput = {
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          turnSeq: ctx.turnSeq,
        };
        if (action === 'complete_task') {
          const evidence = data.evidence;
          if (
            typeof data.summary !== 'string' ||
            !Array.isArray(evidence) ||
            evidence.some(
              (entry) =>
                typeof asRecord(entry).criterionId !== 'string' ||
                typeof asRecord(entry).text !== 'string',
            )
          )
            throw new Error('Entrada inválida para complete_task.');
          await completeTask(
            { db, events, clock, gateway: { closeRun } },
            {
              ...taskInput,
              summary: data.summary,
              evidence: evidence.map((entry) => {
                const item = asRecord(entry);
                return {
                  criterionId: item.criterionId as string,
                  text: item.text as string,
                };
              }),
            },
          );
          result = {
            content: 'Tarefa enviada para verificação.',
            isError: false,
          };
        } else if (action === 'submit_review') {
          if (
            (data.verdict !== 'approved' &&
              data.verdict !== 'changes_requested') ||
            !Array.isArray(data.findings) ||
            data.findings.some((finding) => typeof finding !== 'string')
          )
            throw new Error('Entrada inválida para submit_review.');
          const review = await submitTaskReview(
            { db, queue, events, clock },
            {
              ...taskInput,
              verdict: data.verdict,
              findings: data.findings as string[],
            },
          );
          result = review.blocked
            ? {
                content:
                  'Limite de revisões excedido; a tarefa raiz foi bloqueada para decisão humana.',
                isError: false,
              }
            : {
                content:
                  review.verdict === 'approved'
                    ? 'Revisão aprovada.'
                    : 'Apontamentos registrados; o responsável da tarefa pai foi chamado.',
                isError: false,
              };
        } else if (action === 'report_blocker') {
          if (typeof data.reason !== 'string' || typeof data.needs !== 'string')
            throw new Error('Entrada inválida para report_blocker.');
          await reportTaskBlocker(
            { db, queue, events, clock },
            {
              ...taskInput,
              reason: data.reason,
              needs: data.needs,
            },
          );
          result = { content: 'Impedimento registrado.', isError: false };
        } else if (action === 'resume_task') {
          if (typeof data.taskId !== 'string' || typeof data.note !== 'string')
            throw new Error('Entrada inválida para resume_task.');
          await resumeTask(
            { db, queue, events },
            {
              orgId: ctx.orgId,
              taskId: data.taskId,
              actor: { kind: 'agent', id: ctx.agentId },
              note: data.note,
            },
          );
          result = {
            content: 'Tarefa retomada e responsável chamado.',
            isError: false,
          };
        } else if (action === 'approve_task') {
          if (data.note !== undefined && typeof data.note !== 'string')
            throw new Error('Entrada inválida para approve_task.');
          await approveTask(
            {
              db,
              queue,
              events,
              clock,
              gateway: { closeRun },
              cleanupDevWorktree: deps.cleanupDevWorktree,
            },
            {
              ...taskInput,
              ...(typeof data.note === 'string' ? { note: data.note } : {}),
            },
          );
          result = { content: 'Tarefa aprovada.', isError: false };
        } else {
          if (
            typeof data.reason !== 'string' ||
            !Array.isArray(data.failed) ||
            data.failed.some((id) => typeof id !== 'string')
          )
            throw new Error('Entrada inválida para reject_task.');
          const rejection = await rejectTask(
            { db, queue, events, clock, gateway: { closeRun } },
            {
              ...taskInput,
              reason: data.reason,
              failed: data.failed as string[],
            },
          );
          result = rejection.blocked
            ? {
                content: 'Tarefa bloqueada após três reprovações.',
                isError: false,
              }
            : {
                content:
                  'Tarefa reprovada; a execução do responsável será retomada ao finalizar a verificação.',
                isError: false,
              };
        }
      }
    } catch (error) {
      result = {
        content: error instanceof Error ? error.message : String(error),
        isError: true,
      };
    }
    if (!result.isError) await recordTaskAction(ctx, action, taskId);
    return result;
  }

  async function callSendMessage(ctx: TurnCtx, value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return {
        content: 'Entrada inválida para send_message: informe to e text.',
        isError: true,
      };
    const data = asRecord(value);
    if (
      Object.keys(data).some(
        (key) => !['to', 'text', 'mentions'].includes(key),
      ) ||
      typeof data.to !== 'string' ||
      typeof data.text !== 'string' ||
      (data.mentions !== undefined && !Array.isArray(data.mentions))
    )
      return {
        content: 'Entrada inválida para send_message: informe to e text.',
        isError: true,
      };
    const to = data.to.trim();
    const text = data.text.trim();
    const rawMentions = data.mentions ?? [];
    if (
      Array.from(to).length < 2 ||
      Array.from(to).length > 256 ||
      Array.from(text).length < 1 ||
      Array.from(text).length > 4000 ||
      rawMentions.length > 20 ||
      rawMentions.some(
        (mention) =>
          typeof mention !== 'string' || !/^[a-z0-9_]{2,32}$/i.test(mention),
      )
    )
      return {
        content:
          'Entrada inválida para send_message: to é obrigatório e text deve ter de 1 a 4000 caracteres.',
        isError: true,
      };
    const channelTarget = /^#([a-z0-9-]{1,80})$/i.exec(to);
    const directTarget = /^@(.{1,255})$/s.exec(to);
    if (!channelTarget && !directTarget)
      return {
        content: 'Destino inválido: use #canal, @agente ou @pessoa.',
        isError: true,
      };
    const mentionHandles = [
      ...new Set(rawMentions.map((item) => item.toLowerCase())),
    ];
    if (data.mentions !== undefined && !channelTarget)
      return {
        content: 'mentions só pode ser usado ao enviar para #canal.',
        isError: true,
      };

    const outcome = await db.transaction(async (tx) => {
      const runFilters = and(
        eq(schema.agentRuns.id, ctx.runId),
        eq(schema.agentRuns.orgId, ctx.orgId),
        eq(schema.agentRuns.agentId, ctx.agentId),
        ctx.channelId
          ? eq(schema.agentRuns.channelId, ctx.channelId)
          : isNull(schema.agentRuns.channelId),
      );
      const [observedRun] = await tx
        .select({
          taskId: schema.agentRuns.taskId,
          reason: schema.agentRuns.reason,
        })
        .from(schema.agentRuns)
        .where(runFilters);
      if (!observedRun)
        return { error: 'A execução não está ativa para enviar mensagens.' };
      if (observedRun.reason === 'verify')
        return { error: 'send_message não está disponível em verify.' };
      if (observedRun.reason === 'task') {
        if (!observedRun.taskId)
          return { error: 'A execução de tarefa não tem uma tarefa ativa.' };
        await tx.execute(
          sql`select id from tasks where id = ${observedRun.taskId} for update`,
        );
      }
      await lockRun(tx, ctx.runId);
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(and(runFilters, eq(schema.agentRuns.status, 'running')));
      if (!run || run.turnSeq !== ctx.turnSeq)
        return { error: 'A execução não está ativa para enviar mensagens.' };
      if (
        !['mention', 'chief', 'handoff', 'dm', 'message', 'task'].includes(
          run.reason,
        )
      )
        return { error: 'send_message não está disponível nesta execução.' };
      let task: typeof schema.tasks.$inferSelect | null = null;
      if (run.reason === 'task') {
        if (!run.taskId)
          return { error: 'A execução de tarefa não tem uma tarefa ativa.' };
        const [currentTask] = await tx
          .select()
          .from(schema.tasks)
          .where(
            and(
              eq(schema.tasks.id, run.taskId),
              eq(schema.tasks.orgId, ctx.orgId),
              eq(schema.tasks.status, 'in_progress'),
            ),
          );
        if (!currentTask)
          return { error: 'A tarefa não está ativa para enviar mensagens.' };
        task = currentTask;
      }
      const previousSends = await tx
        .select({ data: schema.agentRunSteps.data })
        .from(schema.agentRunSteps)
        .where(
          and(
            eq(schema.agentRunSteps.runId, run.id),
            eq(schema.agentRunSteps.kind, 'message_sent'),
          ),
        );
      const sendsThisTurn = previousSends.filter(
        ({ data: stepData }) => asRecord(stepData).turnSeq === ctx.turnSeq,
      ).length;
      if (sendsThisTurn >= 5)
        return { error: 'Limite de 5 envios por turno atingido.' };

      const [sender] = await tx
        .select({
          id: schema.agents.id,
          handle: schema.agents.handle,
          name: schema.agents.name,
          role: schema.agents.role,
        })
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.id, run.agentId),
            eq(schema.agents.orgId, ctx.orgId),
            isNull(schema.agents.deletedAt),
          ),
        );
      if (!sender)
        return { error: 'O agente desta execução não está mais ativo.' };

      let destination: typeof schema.channels.$inferSelect;
      let destinationName: string;
      let createdDm = false;
      let memberRecipient: { id: string; name: string } | null = null;
      let requestedAgents: Array<{
        id: string;
        handle: string;
        name: string;
        role: string;
      }> = [];
      let body = text;
      if (channelTarget) {
        const channelName = channelTarget[1]?.toLowerCase() ?? '';
        const [channel] = await tx
          .select()
          .from(schema.channels)
          .where(
            and(
              eq(schema.channels.orgId, ctx.orgId),
              eq(schema.channels.kind, 'channel'),
              sql`lower(${schema.channels.name}) = ${channelName}`,
            ),
          )
          .for('share');
        if (!channel)
          return { error: `Não encontrei o canal #${channelName}.` };
        if (run.reason !== 'task' && run.channelId === channel.id)
          return {
            error:
              'Esta execução já está respondendo nesta conversa; responda normalmente.',
          };
        if (sender.role !== 'workspace_bot') {
          const [membership] = await tx
            .select({ id: schema.channelMembers.id })
            .from(schema.channelMembers)
            .where(
              and(
                eq(schema.channelMembers.channelId, channel.id),
                eq(schema.channelMembers.agentId, sender.id),
              ),
            );
          if (!membership)
            return {
              error: `O agente precisa ser membro de #${channel.name} para enviar mensagens.`,
            };
        }
        destination = channel;
        destinationName = `#${channel.name}`;
        if (mentionHandles.length) {
          requestedAgents = await tx
            .select({
              id: schema.agents.id,
              handle: schema.agents.handle,
              name: schema.agents.name,
              role: schema.agents.role,
            })
            .from(schema.agents)
            .innerJoin(
              schema.channelMembers,
              eq(schema.channelMembers.agentId, schema.agents.id),
            )
            .where(
              and(
                eq(schema.agents.orgId, ctx.orgId),
                eq(schema.channelMembers.channelId, channel.id),
                isNull(schema.agents.deletedAt),
                inArray(schema.agents.handle, mentionHandles),
              ),
            )
            .for('share', { of: schema.agents });
          const resolvedHandles = new Set(
            requestedAgents.map(({ handle }) => handle.toLowerCase()),
          );
          const missing = mentionHandles.filter(
            (handle) => !resolvedHandles.has(handle),
          );
          if (missing.length)
            return {
              error: `Agente(s) ${missing.map((handle) => `@${handle}`).join(', ')} não é membro do canal #${channel.name}.`,
            };
          for (const { handle } of requestedAgents) {
            const mentionPattern = new RegExp(
              `(^|[^A-Za-z0-9_.@-])@${handle}(?=$|[^A-Za-z0-9_])`,
              'i',
            );
            if (!mentionPattern.test(body)) body += ` @${handle}`;
          }
        }
      } else {
        if (mentionHandles.length)
          return { error: 'mentions só pode ser usado ao enviar para #canal.' };
        const lookup = directTarget?.[1]?.trim() ?? '';
        const [targetAgent] = await tx
          .select({
            id: schema.agents.id,
            handle: schema.agents.handle,
            name: schema.agents.name,
            role: schema.agents.role,
          })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.orgId, ctx.orgId),
              sql`lower(${schema.agents.handle}) = ${lookup.toLowerCase()}`,
              isNull(schema.agents.deletedAt),
            ),
          );
        if (targetAgent) {
          if (targetAgent.id === sender.id)
            return { error: 'Você não pode enviar uma DM para si mesmo.' };
          requestedAgents = [targetAgent];
          destinationName = `@${targetAgent.handle}`;
        } else {
          const [memberById] = await tx
            .select({ id: schema.members.id, name: schema.user.name })
            .from(schema.members)
            .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
            .where(
              and(
                eq(schema.members.orgId, ctx.orgId),
                eq(schema.members.id, lookup),
              ),
            );
          let targetMember = memberById;
          if (!targetMember) {
            const matchingMembers = await tx
              .select({ id: schema.members.id, name: schema.user.name })
              .from(schema.members)
              .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
              .where(
                and(
                  eq(schema.members.orgId, ctx.orgId),
                  sql`lower(${schema.user.name}) = ${lookup.toLowerCase()}`,
                ),
              );
            if (matchingMembers.length > 1)
              return {
                error: `Pessoa @${lookup} ambígua. Candidatos: ${matchingMembers.map(({ name, id }) => `${name} (${id})`).join(', ')}.`,
              };
            targetMember = matchingMembers[0];
          }
          if (!targetMember) {
            const candidates = await tx
              .select({ id: schema.members.id, name: schema.user.name })
              .from(schema.members)
              .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
              .where(eq(schema.members.orgId, ctx.orgId))
              .limit(10);
            const candidateList = candidates.length
              ? candidates.map(({ name, id }) => `${name} (${id})`).join(', ')
              : 'nenhum';
            return {
              error: `Pessoa @${lookup} não encontrada. Candidatos: ${candidateList}.`,
            };
          }
          memberRecipient = targetMember;
          destinationName = `@${targetMember.name}`;
        }
        const target = targetAgent
          ? { kind: 'agent' as const, id: targetAgent.id }
          : {
              kind: 'member' as const,
              id: memberRecipient?.id ?? '',
            };
        const participantKeys = [
          `a:${sender.id}`,
          `${target.kind === 'agent' ? 'a' : 'm'}:${target.id}`,
        ].sort();
        const dmKey = participantKeys.join('|');
        const proposedChannelId = newId();
        const [createdChannel] = await tx
          .insert(schema.channels)
          .values({
            id: proposedChannelId,
            orgId: ctx.orgId,
            name: `dm-${proposedChannelId.slice(-8)}`,
            kind: 'dm',
            dmKey,
          })
          .onConflictDoNothing({
            target: [schema.channels.orgId, schema.channels.dmKey],
            where: sql`${schema.channels.kind} = 'dm'`,
          })
          .returning();
        if (createdChannel) {
          createdDm = true;
          await tx.insert(schema.channelMembers).values([
            {
              id: newId(),
              orgId: ctx.orgId,
              channelId: createdChannel.id,
              agentId: sender.id,
            },
            {
              id: newId(),
              orgId: ctx.orgId,
              channelId: createdChannel.id,
              ...(target.kind === 'agent'
                ? { agentId: target.id }
                : { memberId: target.id }),
            },
          ]);
          destination = createdChannel;
        } else {
          const [existingChannel] = await tx
            .select()
            .from(schema.channels)
            .where(
              and(
                eq(schema.channels.orgId, ctx.orgId),
                eq(schema.channels.dmKey, dmKey),
                eq(schema.channels.kind, 'dm'),
              ),
            );
          if (!existingChannel)
            throw new Error('Concurrent DM insert was not visible');
          destination = existingChannel;
        }
        if (run.reason !== 'task' && run.channelId === destination.id)
          return {
            error:
              'Esta execução já está respondendo nesta conversa; responda normalmente.',
          };
      }

      let rootMessageId: string | null = null;
      const hop = run.reason === 'task' ? 0 : run.hop + 1;
      if (run.reason !== 'task') {
        const [trigger] = await tx
          .select({
            id: schema.messages.id,
            rootMessageId: schema.messages.rootMessageId,
          })
          .from(schema.messages)
          .where(
            and(
              eq(schema.messages.id, run.triggerMessageId),
              eq(schema.messages.orgId, ctx.orgId),
            ),
          );
        if (!trigger)
          return {
            error: 'A mensagem que iniciou a execução não existe mais.',
          };
        rootMessageId = trigger.rootMessageId ?? trigger.id;
        await tx.execute(
          sql`select id from messages where id = ${rootMessageId} for update`,
        );
      }
      const limitExceeded =
        run.reason !== 'task' && hop > CONVERSATION_MAX_HOPS;
      const activatedAgents = limitExceeded
        ? []
        : requestedAgents.filter(({ id }) => id !== run.agentId);
      const messageId = newId();
      await tx.insert(schema.messages).values({
        id: messageId,
        orgId: ctx.orgId,
        channelId: destination.id,
        authorKind: 'agent',
        authorAgentId: sender.id,
        body,
        hop,
        runId: run.id,
        sentByTaskId: run.reason === 'task' ? run.taskId : null,
        rootMessageId,
      });
      const createdAt = clock();
      const seq = await nextStepSeq(tx, run.id);
      const stepData = {
        to: destinationName,
        channelId: destination.id,
        messageId,
        turnSeq: ctx.turnSeq,
      };
      await tx.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId: ctx.orgId,
        runId: run.id,
        seq,
        kind: 'message_sent',
        data: stepData,
        createdAt,
      });
      const step: StepDTO = {
        runId: run.id,
        channelId: run.channelId,
        taskId: run.taskId,
        seq,
        kind: 'message_sent',
        to: destinationName,
        targetChannelId: destination.id,
        messageId,
        toolUseId: null,
        name: null,
        agent: null,
        task: null,
        summary: `Enviou para ${destinationName}`,
        ok: null,
        createdAt: createdAt.toISOString(),
      };
      let taskEventId: string | null = null;
      if (task) {
        taskEventId = await insertTaskEvent(tx, {
          taskId: task.id,
          orgId: task.orgId,
          kind: 'message_sent',
          actor: { kind: 'agent', id: sender.id },
          data: {
            to: destinationName,
            channelId: destination.id,
            messageId,
          },
        });
      }
      const childRunIds: string[] = [];
      for (const targetAgent of activatedAgents) {
        const childRunId = newId();
        await tx.insert(schema.agentRuns).values({
          id: childRunId,
          orgId: ctx.orgId,
          agentId: targetAgent.id,
          channelId: destination.id,
          triggerMessageId: messageId,
          status: 'queued',
          turnSeq: 1,
          hop,
          eventDepth: run.eventDepth,
          reason: 'message',
          transcript: { version: 1, turns: [] },
        });
        await queue.enqueue(tx, {
          name: 'agent_run.execute',
          payload: { runId: childRunId },
          jobKey: `run:${childRunId}:1`,
          priority: 0,
        });
        childRunIds.push(childRunId);
      }
      return {
        destinationName,
        destinationChannelId: destination.id,
        createdDm,
        messageId,
        step,
        childRunIds,
        activatedHandles: activatedAgents.map(({ handle }) => handle),
        limitExceeded,
        taskEventId,
        task: task
          ? { id: task.id, orgId: task.orgId, channelId: task.channelId }
          : null,
        memberRecipient,
        sender: {
          id: sender.id,
          handle: sender.handle,
          name: sender.name,
          role: sender.role as 'agent' | 'workspace_bot',
        },
        body,
        taskId: run.reason === 'task' ? run.taskId : null,
      };
    });
    if ('error' in outcome) return { content: outcome.error, isError: true };

    if (outcome.createdDm)
      await events.publish({
        type: 'channel.created',
        orgId: ctx.orgId,
        channelId: outcome.destinationChannelId,
      });
    await events.publish({
      type: 'message.created',
      orgId: ctx.orgId,
      channelId: outcome.destinationChannelId,
      messageId: outcome.messageId,
      ...(outcome.taskId ? { taskId: outcome.taskId } : {}),
    });
    await events.publish({ type: 'run.step', step: outcome.step });
    if (outcome.task && outcome.taskEventId)
      await publishTaskChanges(events, outcome.task, [outcome.taskEventId]);
    for (const runId of outcome.childRunIds)
      await events.publish({
        type: 'run.updated',
        orgId: ctx.orgId,
        channelId: outcome.destinationChannelId,
        runId,
      });
    if (outcome.memberRecipient) {
      await events.publish({
        type: 'channel.unread',
        orgId: ctx.orgId,
        channelId: outcome.destinationChannelId,
        memberId: outcome.memberRecipient.id,
        unread: await getUnreadCount(
          db,
          outcome.destinationChannelId,
          outcome.memberRecipient.id,
        ),
      });
      await events.publish({
        type: 'notification',
        orgId: ctx.orgId,
        memberId: outcome.memberRecipient.id,
        kind: 'dm',
        channelId: outcome.destinationChannelId,
        from: {
          kind: 'agent',
          id: outcome.sender.id,
          handle: outcome.sender.handle,
          name: outcome.sender.name,
          role: outcome.sender.role,
        },
        preview: Array.from(outcome.body).slice(0, 160).join(''),
      });
    }
    const activated = outcome.activatedHandles.length
      ? ` acionou ${outcome.activatedHandles.map((handle) => `@${handle}`).join(', ')}.`
      : outcome.limitExceeded
        ? ' limite de repasses: ninguém foi acionado.'
        : '';
    return {
      content: `Enviado para ${outcome.destinationName}.${activated}`,
      isError: false,
    };
  }

  async function callRecordsTool(
    ctx: TurnCtx,
    name: RecordsToolName,
    input: unknown,
  ) {
    const [run] = await db
      .select({ reason: schema.agentRuns.reason })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.agentRuns.agentId, ctx.agentId),
        ),
      );
    if (!run || run.reason === 'verify')
      return {
        content: 'A execução não permite usar registros.',
        isError: true,
      };
    return runRecordsTool(
      db,
      { orgId: ctx.orgId, agentId: ctx.agentId, sourceRunId: ctx.runId },
      name,
      input,
    );
  }

  async function callGoalTool(
    ctx: TurnCtx,
    name: 'update_goal',
    input: unknown,
  ) {
    const [run] = await db
      .select({ reason: schema.agentRuns.reason })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.agentRuns.agentId, ctx.agentId),
        ),
      );
    if (!run || run.reason === 'verify')
      return {
        content: 'A execução não permite atualizar objetivos.',
        isError: true,
      };
    const result = await runAgentGoalTool(
      db,
      { orgId: ctx.orgId, agentId: ctx.agentId },
      name,
      input,
    );
    if (!result.isError) {
      const goalId = (input as { goalId: string }).goalId;
      await events.publish({
        type: 'agent.goal.updated',
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        goalId,
      });
    }
    return result;
  }

  /** GUI-55 (R3): a execução nasceu de uma mensagem do próprio dono da org. */
  async function ownerAskedRun(ctx: TurnCtx) {
    const [row] = await db
      .select({ role: schema.members.role, reason: schema.agentRuns.reason })
      .from(schema.agentRuns)
      .innerJoin(
        schema.messages,
        eq(schema.messages.id, schema.agentRuns.triggerMessageId),
      )
      .innerJoin(
        schema.members,
        eq(schema.members.id, schema.messages.authorMemberId),
      )
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.messages.authorKind, 'member'),
        ),
      );
    return (
      row?.role === 'owner' && ['mention', 'dm', 'chief'].includes(row.reason)
    );
  }

  /** WhatsApp (GUI-54, R9 e R10): a política decide; a aprovação usa o cartão de sempre. */
  const whatsappTurns = new Map<string, Promise<unknown>>();
  /** Uma chamada por vez em cada execução: a checagem de envio repetido precisa ver a anterior na fila. */
  async function callWhatsappTool(
    ctx: TurnCtx,
    name: WhatsappToolName,
    input: unknown,
  ) {
    const before = whatsappTurns.get(ctx.runId) ?? Promise.resolve();
    const mine = before
      .catch(() => {})
      .then(() => runWhatsappCall(ctx, name, input));
    whatsappTurns.set(ctx.runId, mine);
    try {
      return await mine;
    } finally {
      if (whatsappTurns.get(ctx.runId) === mine)
        whatsappTurns.delete(ctx.runId);
    }
  }

  async function runWhatsappCall(
    ctx: TurnCtx,
    name: WhatsappToolName,
    input: unknown,
  ) {
    const [run] = await db
      .select({
        reason: schema.agentRuns.reason,
        status: schema.agentRuns.status,
      })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.agentRuns.agentId, ctx.agentId),
        ),
      );
    if (!run || run.reason === 'verify' || run.status !== 'running')
      return {
        content: 'A execução não permite usar o WhatsApp.',
        isError: true,
      };
    let announce: (() => Promise<void>) | undefined;
    const outcome = runWhatsappTool(db, ctx, name, input, {
      ownerAsked: await ownerAskedRun(ctx),
      ...(deps.whatsappLimits ? { limits: deps.whatsappLimits } : {}),
      now: clock(),
      requestApproval: async (request) => {
        const created = await createWhatsappApproval(ctx, request);
        if ('content' in created) return created;
        announce = created.announce;
        return { approvalId: created.approvalId };
      },
      search: (query) =>
        searchWhatsappMessages(db, embedder, { orgId: ctx.orgId, ...query }),
    });
    try {
      return await outcome;
    } finally {
      // Passo 15 · 08: só avisa com o envio já na fila; antes, a tela aberta relia uma fila vazia.
      await announce?.();
    }
  }

  async function createWhatsappApproval(
    ctx: TurnCtx,
    request: WhatsappApprovalRequest,
  ): Promise<
    | { approvalId: string; announce: () => Promise<void> }
    | { content: string; isError: boolean }
  > {
    const title =
      `Enviar WhatsApp para ${request.conversation.title ?? request.conversation.jid.split('@')[0]}`.slice(
        0,
        200,
      );
    const input = {
      conversationId: request.conversation.id,
      text: request.text,
    };
    const hash = actionHash('whatsapp_send_text', input);
    const outcome = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.status, 'running'),
          ),
        );
      if (!run || run.turnSeq !== ctx.turnSeq)
        return { kind: 'invalid' as const };
      const [existing] = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.actionHash, hash),
            eq(schema.approvals.status, 'pending'),
          ),
        );
      if (existing) return { kind: 'existing' as const, approval: existing };
      if ((await pendingCount(tx, ctx)) >= 3) return { kind: 'limit' as const };
      const id = newId();
      const [approval] = await tx
        .insert(schema.approvals)
        .values({
          id,
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          channelId: ctx.channelId,
          toolName: 'whatsapp_send_text',
          input,
          actionHash: hash,
          title,
          detail: request.text,
          deciderScope: 'owner',
          reason: WHATSAPP_APPROVAL_REASONS[request.code],
          risk: request.risk,
          expiresAt: new Date(clock().getTime() + DAY),
        })
        .returning();
      if (!approval) return { kind: 'invalid' as const };
      await insertStep(tx, ctx.orgId, ctx.runId, 'approval', {
        approvalId: id,
        status: 'pending',
        turnSeq: ctx.turnSeq,
      });
      return { kind: 'created' as const, approval };
    });
    if (outcome.kind === 'invalid')
      return {
        content: 'A execução não está ativa; não tente repetir a chamada.',
        isError: true,
      };
    if (outcome.kind === 'limit')
      return {
        content: 'O limite de pedidos pendentes neste turno foi atingido.',
        isError: true,
      };
    if (outcome.kind === 'existing')
      return {
        content: `Já existe uma aprovação pendente para esta mensagem. Não tente de novo; aguarde o dono.`,
        isError: true,
      };
    const approval = await approvalDTO(db, outcome.approval);
    return {
      approvalId: outcome.approval.id,
      announce: async () => {
        await events.publish({
          type: 'approval.updated',
          orgId: ctx.orgId,
          channelId: ctx.channelId,
          taskId: approval.taskId,
          approval,
        });
      },
    };
  }

  async function callRecall(ctx: TurnCtx, input: unknown) {
    const [run] = await db
      .select({ channelId: schema.agentRuns.channelId })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.agentRuns.agentId, ctx.agentId),
        ),
      );
    if (!run)
      return { content: 'A execução não permite buscar.', isError: true };
    return runRecallTool(
      db,
      embedder,
      { orgId: ctx.orgId, agentId: ctx.agentId, channelId: run.channelId },
      input,
    );
  }

  async function callMemoryTool(
    ctx: TurnCtx,
    name: 'update_memory' | 'update_team_memory',
    value: unknown,
  ) {
    const input = asRecord(value);
    const mode = input.mode;
    const text = input.text;
    if (
      (mode !== 'append' && mode !== 'replace') ||
      typeof text !== 'string' ||
      Array.from(text).length > 8000 ||
      (input.team !== undefined &&
        (typeof input.team !== 'string' || input.team.length === 0)) ||
      Object.keys(input).some(
        (key) => key !== 'mode' && key !== 'text' && key !== 'team',
      )
    )
      return {
        content:
          'Entrada inválida: informe mode append ou replace e text de até 8000 caracteres.',
        isError: true,
      };
    const outcome = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            eq(schema.agentRuns.status, 'running'),
            eq(schema.agentRuns.turnSeq, ctx.turnSeq),
            ctx.channelId
              ? eq(schema.agentRuns.channelId, ctx.channelId)
              : isNull(schema.agentRuns.channelId),
          ),
        );
      if (!run || run.reason === 'verify')
        return {
          error: 'A execução não está ativa ou não permite atualizar memória.',
        };
      let previous: string;
      let teamId: string | null = null;
      if (name === 'update_memory') {
        const [agent] = await tx
          .select({ memory: schema.agents.memory })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.id, ctx.agentId),
              eq(schema.agents.orgId, ctx.orgId),
              isNull(schema.agents.deletedAt),
            ),
          )
          .for('update');
        if (!agent) return { error: 'Agente inexistente.' };
        previous = agent.memory;
      } else {
        const teams = await tx
          .select({
            id: schema.teams.id,
            name: schema.teams.name,
            memory: schema.teams.memory,
          })
          .from(schema.teams)
          .leftJoin(
            schema.teamMembers,
            and(
              eq(schema.teamMembers.teamId, schema.teams.id),
              eq(schema.teamMembers.agentId, ctx.agentId),
            ),
          )
          .where(
            and(
              eq(schema.teams.orgId, ctx.orgId),
              isNull(schema.teams.deletedAt),
              or(
                eq(schema.teamMembers.agentId, ctx.agentId),
                eq(schema.teams.leaderAgentId, ctx.agentId),
              ),
            ),
          );
        if (!teams.length)
          return { error: 'Agente não pertence a nenhum time.' };
        let requestedTeam: (typeof teams)[number] | undefined;
        if (typeof input.team === 'string') {
          requestedTeam = teams.find(
            ({ id, name }) => id === input.team || name === input.team,
          );
          if (!requestedTeam)
            return {
              error: `Agente não pertence ao time solicitado. Times do agente: ${teams
                .map(({ name }) => name)
                .sort((a, b) => a.localeCompare(b))
                .join(', ')}.`,
            };
        } else {
          const [active] = run.taskId
            ? await tx
                .select({ teamId: schema.teams.id })
                .from(schema.tasks)
                .innerJoin(
                  schema.teams,
                  eq(schema.teams.id, schema.tasks.assigneeTeamId),
                )
                .where(
                  and(
                    eq(schema.tasks.id, run.taskId),
                    eq(schema.tasks.orgId, ctx.orgId),
                    isNull(schema.teams.deletedAt),
                  ),
                )
            : [];
          if (active) {
            requestedTeam = teams.find(({ id }) => id === active.teamId);
            if (!requestedTeam)
              return { error: 'Agente não pertence ao time ativo.' };
          } else if (teams.length === 1) {
            requestedTeam = teams[0];
          }
          if (!requestedTeam)
            return {
              error: `Informe team: há mais de um time disponível (${teams
                .map(({ name }) => name)
                .sort((a, b) => a.localeCompare(b))
                .join(', ')}).`,
            };
        }
        const [team] = await tx
          .select({ memory: schema.teams.memory })
          .from(schema.teams)
          .where(
            and(
              eq(schema.teams.id, requestedTeam.id),
              eq(schema.teams.orgId, ctx.orgId),
              isNull(schema.teams.deletedAt),
            ),
          )
          .for('update');
        if (!team) return { error: 'Time inexistente.' };
        previous = team.memory;
        teamId = requestedTeam.id;
      }
      const next =
        mode === 'replace'
          ? text
          : previous && text
            ? `${previous}\n${text}`
            : previous || text;
      const chars = Array.from(next).length;
      if (chars > 8000)
        return { error: 'A memória ultrapassaria 8000 caracteres.' };
      if (teamId)
        await tx
          .update(schema.teams)
          .set({ memory: next })
          .where(
            and(eq(schema.teams.id, teamId), eq(schema.teams.orgId, ctx.orgId)),
          );
      else
        await tx
          .update(schema.agents)
          .set({ memory: next })
          .where(
            and(
              eq(schema.agents.id, ctx.agentId),
              eq(schema.agents.orgId, ctx.orgId),
            ),
          );
      const kind = teamId ? 'team_memory_updated' : 'memory_updated';
      const data = teamId ? { teamId, mode, chars } : { mode, chars };
      const seq = await nextStepSeq(tx, run.id);
      const createdAt = clock().toISOString();
      await tx.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId: ctx.orgId,
        runId: run.id,
        seq,
        kind,
        data,
      });
      const step: StepDTO = {
        runId: run.id,
        channelId: run.channelId,
        taskId: run.taskId,
        seq,
        kind,
        toolUseId: null,
        name: null,
        agent: null,
        task: null,
        summary: teamId
          ? 'Atualizou a memória do time'
          : 'Atualizou a memória do agente',
        data,
        ok: true,
        createdAt,
      };
      return { step };
    });
    if ('error' in outcome) return { content: outcome.error, isError: true };
    await events.publish({ type: 'run.step', step: outcome.step });
    return { content: 'Memória atualizada.', isError: false };
  }

  async function callAddRule(ctx: TurnCtx, input: unknown) {
    const data = asRecord(input);
    const rawText = typeof data.text === 'string' ? data.text : '';
    const text = rawText.trim();
    if (
      !text ||
      containsRuleControl(text) ||
      Array.from(text).length > 500 ||
      Object.keys(data).some((key) => key !== 'text')
    )
      return {
        content:
          'Entrada inválida para add_rule: text deve ter de 1 a 500 caracteres.',
        isError: true,
      };
    const [run] = await db
      .select({
        triggerMessageId: schema.agentRuns.triggerMessageId,
        turnSeq: schema.agentRuns.turnSeq,
        status: schema.agentRuns.status,
        reason: schema.agentRuns.reason,
      })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
          eq(schema.agentRuns.agentId, ctx.agentId),
        ),
      );
    const [trigger] = run?.triggerMessageId
      ? await db
          .select({
            authorKind: schema.messages.authorKind,
            authorMemberId: schema.messages.authorMemberId,
          })
          .from(schema.messages)
          .where(
            and(
              eq(schema.messages.id, run.triggerMessageId),
              eq(schema.messages.orgId, ctx.orgId),
            ),
          )
      : [];
    if (
      !run ||
      run.status !== 'running' ||
      run.turnSeq !== ctx.turnSeq ||
      !['mention', 'dm', 'chief'].includes(run.reason) ||
      trigger?.authorKind !== 'member' ||
      !trigger.authorMemberId
    )
      return { content: 'human_authorization_required', isError: true };
    const outcome = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      const [lockedRun] = await tx
        .select({
          status: schema.agentRuns.status,
          turnSeq: schema.agentRuns.turnSeq,
        })
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
          ),
        );
      if (lockedRun?.status !== 'running' || lockedRun.turnSeq !== ctx.turnSeq)
        return { kind: 'invalid' as const };
      const [existing] = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.toolName, 'add_rule'),
            eq(schema.approvals.status, 'pending'),
          ),
        );
      if (existing) return { kind: 'existing' as const, approval: existing };
      if ((await pendingCount(tx, ctx)) >= 3) return { kind: 'limit' as const };
      const [agent] = await tx
        .select({ name: schema.agents.name })
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.orgId, ctx.orgId),
            eq(schema.agents.id, ctx.agentId),
          ),
        );
      if (!agent) return { kind: 'invalid' as const };
      const id = newId();
      const title = `Salvar regra para ${agent.name}: ${text}`;
      const [approval] = await tx
        .insert(schema.approvals)
        .values({
          id,
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          channelId: ctx.channelId,
          toolName: 'add_rule',
          input: { text },
          actionHash: actionHash('add_rule', { text }),
          title,
          detail: 'Salvar esta regra na memória persistente do agente.',
          expiresAt: new Date(clock().getTime() + DAY),
        })
        .returning();
      if (!approval) return { kind: 'invalid' as const };
      await insertStep(tx, ctx.orgId, ctx.runId, 'approval', {
        approvalId: id,
        status: 'pending',
        turnSeq: ctx.turnSeq,
      });
      return { kind: 'created' as const, approval };
    });
    if (outcome.kind === 'limit')
      return {
        content: 'O limite de pedidos pendentes neste turno foi atingido.',
        isError: true,
      };
    if (outcome.kind === 'invalid')
      return { content: 'human_authorization_required', isError: true };
    if (outcome.kind === 'existing')
      return {
        content: `Já existe uma aprovação pendente: ${outcome.approval.title}. Não tente de novo; aguarde a decisão humana.`,
        isError: true,
      };
    const approval = await approvalDTO(db, outcome.approval);
    await events.publish({
      type: 'approval.updated',
      orgId: ctx.orgId,
      channelId: ctx.channelId,
      taskId: approval.taskId,
      approval,
    });
    return {
      content: `Pedi aprovação para: ${approval.title}. Termine sua resposta informando que a pessoa pode aprovar ou rejeitar.`,
      isError: false,
    };
  }

  async function call(ctx: TurnCtx, req: { name: string; input: unknown }) {
    const name = req.name.startsWith('mcp__yard__')
      ? req.name.slice('mcp__yard__'.length)
      : req.name;
    // Modo ensaio (GUI-53, R2): ferramenta do Yard que escreve devolve sucesso simulado.
    if (!REHEARSAL_REAL_YARD_TOOLS.has(name) && isKnownYardTool(name)) {
      const rehearsal = await rehearsalContextForRun(db, ctx.orgId, ctx.runId);
      if (rehearsal) {
        const summary = summarizeRehearsalWrite(name, req.input);
        await recordRehearsalWrite(db, {
          orgId: ctx.orgId,
          source: 'tool',
          tool: name,
          input: req.input,
          summary,
          taskId: rehearsal.taskId,
          workflowRunId: rehearsal.workflowRunId,
          agentRunId: ctx.runId,
          agentId: ctx.agentId,
        });
        return { content: `${REHEARSAL_NOTICE} (${summary})`, isError: false };
      }
    }
    if (isRecordsTool(name)) return callRecordsTool(ctx, name, req.input);
    if (isGoalTool(name)) return callGoalTool(ctx, name, req.input);
    if (name === RECALL_TOOL_NAME) return callRecall(ctx, req.input);
    if (isWhatsappTool(name)) return callWhatsappTool(ctx, name, req.input);
    if (isWorkflowDraftTool(name))
      return callWorkflowDraftTool(ctx, name, req.input);
    if (name === 'update_memory' || name === 'update_team_memory')
      return callMemoryTool(ctx, name, req.input);
    if (name === 'add_rule') return callAddRule(ctx, req.input);
    if (name === 'yard_request_approval')
      return callYardRequestApproval(ctx, req.input);
    if (name === 'desktop_request_session')
      return callDesktopRequestSession(ctx, req.input);
    if (name === 'request_human_help')
      return callRequestHumanHelp(ctx, req.input);
    if (
      name === 'create_task' ||
      name === 'complete_task' ||
      name === 'report_blocker' ||
      name === 'resume_task' ||
      name === 'approve_task' ||
      name === 'reject_task' ||
      name === 'submit_review'
    )
      return callTaskTool(ctx, name, req.input);
    if (name === 'send_message') return callSendMessage(ctx, req.input);
    if (name === 'stay_silent') {
      const input = asRecord(req.input);
      if (
        req.input !== null &&
        req.input !== undefined &&
        (typeof req.input !== 'object' ||
          Array.isArray(req.input) ||
          Object.keys(input).length > 0)
      )
        return {
          content: 'stay_silent não recebe parâmetros.',
          isError: true,
        };
      const recorded = await db.transaction(async (tx) => {
        await lockRun(tx, ctx.runId);
        const [run] = await tx
          .select()
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.id, ctx.runId),
              eq(schema.agentRuns.orgId, ctx.orgId),
              eq(schema.agentRuns.agentId, ctx.agentId),
              ctx.channelId
                ? eq(schema.agentRuns.channelId, ctx.channelId)
                : isNull(schema.agentRuns.channelId),
              eq(schema.agentRuns.status, 'running'),
            ),
          );
        if (!run || run.turnSeq !== ctx.turnSeq) return false;
        await insertStep(tx, ctx.orgId, ctx.runId, 'silent', {
          turnSeq: ctx.turnSeq,
        });
        return true;
      });
      return recorded
        ? {
            content:
              'Ok, ficarei em silêncio. Termine agora sem escrever nada.',
            isError: false,
          }
        : {
            content:
              'A execução não está ativa; continue sem enviar outra resposta.',
            isError: true,
          };
    }
    if (name === 'start_conversation') {
      const channelId = ctx.channelId;
      if (!channelId)
        return {
          content: 'start_conversation exige uma execução ligada a um canal.',
          isError: true,
        };
      const data = asRecord(req.input);
      const participants = data.participants;
      const topic = typeof data.topic === 'string' ? data.topic.trim() : '';
      const objective = data.objective;
      const maxRounds = data.max_rounds;
      if (
        !Array.isArray(participants) ||
        participants.length < 1 ||
        participants.length > CONVERSATION_MAX_PARTICIPANTS ||
        !participants.every(
          (handle) =>
            typeof handle === 'string' && /^[a-z0-9_]{2,32}$/.test(handle),
        ) ||
        Array.from(topic).length < 1 ||
        Array.from(topic).length > 500 ||
        (objective !== undefined &&
          (typeof objective !== 'string' ||
            Array.from(objective).length > 1000)) ||
        (maxRounds !== undefined &&
          (typeof maxRounds !== 'number' ||
            !Number.isInteger(maxRounds) ||
            maxRounds < 2 ||
            maxRounds > 20))
      )
        return {
          content: `Entrada inválida para start_conversation: participants com 1 a ${CONVERSATION_MAX_PARTICIPANTS} handles sem @, topic com 1 a 500 caracteres, objective até 1000 e max_rounds inteiro de 2 a 20.`,
          isError: true,
        };
      const outcome = await db.transaction(async (tx) => {
        await lockRun(tx, ctx.runId);
        const [run] = await tx
          .select()
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.id, ctx.runId),
              eq(schema.agentRuns.orgId, ctx.orgId),
              eq(schema.agentRuns.agentId, ctx.agentId),
              eq(schema.agentRuns.channelId, channelId),
              eq(schema.agentRuns.status, 'running'),
            ),
          );
        if (!run || run.turnSeq !== ctx.turnSeq)
          return { error: 'A execução não está ativa para iniciar conversa.' };
        if (
          run.taskId ||
          !['mention', 'chief', 'handoff', 'dm', 'message'].includes(run.reason)
        )
          return {
            error:
              'start_conversation não está disponível nesta execução (tarefa ou turno de conversa).',
          };
        const started = await startConversation(tx, queue, {
          orgId: ctx.orgId,
          channelId,
          callerAgentId: ctx.agentId,
          callerRunId: ctx.runId,
          participants: participants as string[],
          topic,
          objective: typeof objective === 'string' ? objective : null,
          ...(typeof maxRounds === 'number' ? { maxRounds } : {}),
        });
        // A abertura já está no canal: o turno do chamador termina em silêncio, sem empty_reply.
        if (!('error' in started))
          await insertStep(tx, ctx.orgId, ctx.runId, 'silent', {
            turnSeq: ctx.turnSeq,
            conversationId: started.conversationId,
          });
        return started;
      });
      if ('error' in outcome) return { content: outcome.error, isError: true };
      await events.publish({
        type: 'message.created',
        orgId: ctx.orgId,
        channelId,
        messageId: outcome.openingMessageId,
      });
      await events.publish({
        type: 'conversation.updated',
        orgId: ctx.orgId,
        channelId,
        conversationId: outcome.conversationId,
      });
      await events.publish({
        type: 'run.updated',
        orgId: ctx.orgId,
        channelId,
        runId: outcome.firstRunId,
      });
      return {
        content: `Conversa iniciada com ${outcome.handles.map((handle) => `@${handle}`).join(', ')}; @${outcome.firstHandle} fala primeiro. O sistema passa a vez sozinho: termine seu turno agora sem escrever nada.`,
        isError: false,
      };
    }
    if (name === 'conversation_control') {
      const data = asRecord(req.input);
      const keys = Object.keys(data);
      const len = (value: string) => Array.from(value).length;
      if (
        keys.length < 1 ||
        keys.some(
          (key) => !['next', 'end', 'end_reason', 'summary'].includes(key),
        ) ||
        (data.next !== undefined &&
          (typeof data.next !== 'string' ||
            !/^[a-z0-9_]{2,32}$/.test(data.next))) ||
        (data.end !== undefined && typeof data.end !== 'boolean') ||
        (data.end_reason !== undefined &&
          (typeof data.end_reason !== 'string' ||
            len(data.end_reason) > 300)) ||
        (data.summary !== undefined &&
          (typeof data.summary !== 'string' ||
            len(data.summary.trim()) < 1 ||
            len(data.summary) > 1500))
      )
        return {
          content:
            'Entrada inválida para conversation_control: informe ao menos um de next (handle), end (boolean), end_reason (até 300) ou summary (1 a 1500 caracteres).',
          isError: true,
        };
      const outcome = await db.transaction(async (tx) => {
        await lockRun(tx, ctx.runId);
        const [run] = await tx
          .select()
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.id, ctx.runId),
              eq(schema.agentRuns.orgId, ctx.orgId),
              eq(schema.agentRuns.agentId, ctx.agentId),
              eq(schema.agentRuns.status, 'running'),
            ),
          );
        if (!run || run.turnSeq !== ctx.turnSeq)
          return { error: 'A execução não está ativa.' };
        const [turn] = await tx
          .select({ conversationId: schema.conversationTurns.conversationId })
          .from(schema.conversationTurns)
          .where(eq(schema.conversationTurns.runId, ctx.runId));
        if (run.reason !== 'conversation' || !turn)
          return {
            error: 'conversation_control só existe em turnos de conversa.',
          };
        const previous = await tx
          .select({ data: schema.agentRunSteps.data })
          .from(schema.agentRunSteps)
          .where(
            and(
              eq(schema.agentRunSteps.runId, ctx.runId),
              eq(schema.agentRunSteps.kind, 'conversation_control'),
            ),
          );
        if (
          previous.some((step) => asRecord(step.data).turnSeq === ctx.turnSeq)
        )
          return {
            error:
              'conversation_control já foi usada neste turno; escreva sua fala agora.',
          };
        const [conversation] = await tx
          .select()
          .from(schema.conversations)
          .where(eq(schema.conversations.id, turn.conversationId));
        const step: Record<string, unknown> = { turnSeq: ctx.turnSeq };
        if (typeof data.next === 'string') {
          const rows = await tx
            .select({ id: schema.agents.id, handle: schema.agents.handle })
            .from(schema.agents)
            .where(
              and(
                inArray(
                  schema.agents.id,
                  conversation?.participantAgentIds ?? [],
                ),
                eq(schema.agents.handle, data.next),
                isNull(schema.agents.deletedAt),
              ),
            );
          const target = rows[0];
          if (!target || target.id === ctx.agentId)
            return {
              error: `next deve ser outro participante da conversa; @${data.next} não é.`,
            };
          step.next = target.id;
          step.nextHandle = target.handle;
        }
        if (typeof data.end === 'boolean') step.end = data.end;
        if (typeof data.end_reason === 'string')
          step.endReason = data.end_reason.trim();
        if (typeof data.summary === 'string')
          step.summary = data.summary.trim();
        await insertStep(
          tx,
          ctx.orgId,
          ctx.runId,
          'conversation_control',
          step,
        );
        return { ok: true as const };
      });
      return 'error' in outcome
        ? { content: outcome.error, isError: true }
        : {
            content:
              'Controle registrado. Agora escreva sua fala como texto final da resposta.',
            isError: false,
          };
    }
    if (name === 'delegate') {
      if (!ctx.channelId)
        return {
          content:
            'delegate exige uma execução ligada a um canal; use create_task para delegar trabalho.',
          isError: true,
        };
      const data = asRecord(req.input);
      const handle = data.agent;
      const task = data.task;
      if (
        typeof handle !== 'string' ||
        !/^[a-z0-9_]{2,32}$/.test(handle) ||
        typeof task !== 'string' ||
        Array.from(task.trim()).length < 1 ||
        Array.from(task.trim()).length > 4000
      )
        return {
          content:
            'Entrada inválida para delegate: informe agent como handle sem @ e task com 1 a 4000 caracteres.',
          isError: true,
        };
      const normalizedTask = task.trim();
      const outcome = await db.transaction(async (tx) => {
        await lockRun(tx, ctx.runId);
        const [parent] = await tx
          .select()
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.id, ctx.runId),
              eq(schema.agentRuns.orgId, ctx.orgId),
              eq(schema.agentRuns.agentId, ctx.agentId),
              ctx.channelId
                ? eq(schema.agentRuns.channelId, ctx.channelId)
                : isNull(schema.agentRuns.channelId),
              eq(schema.agentRuns.status, 'running'),
            ),
          );
        if (!parent || parent.turnSeq !== ctx.turnSeq)
          return { error: 'A execução não está ativa para delegar agora.' };
        const delegateSteps = await tx
          .select({ data: schema.agentRunSteps.data })
          .from(schema.agentRunSteps)
          .where(
            and(
              eq(schema.agentRunSteps.runId, ctx.runId),
              eq(schema.agentRunSteps.kind, 'delegate'),
            ),
          );
        if (
          delegateSteps.filter(
            ({ data: stepData }) => asRecord(stepData).turnSeq === ctx.turnSeq,
          ).length >= 3
        )
          return {
            error:
              'Você já delegou 3 tarefas neste turno. Termine sua resposta agora.',
          };
        const [target] = await tx
          .select({ agent: schema.agents })
          .from(schema.agents)
          .innerJoin(
            schema.channelMembers,
            eq(schema.channelMembers.agentId, schema.agents.id),
          )
          .where(
            and(
              eq(schema.agents.orgId, ctx.orgId),
              eq(schema.agents.handle, handle),
              ...(ctx.channelId
                ? [eq(schema.channelMembers.channelId, ctx.channelId)]
                : []),
              isNull(schema.agents.deletedAt),
            ),
          )
          .for('share');
        if (!target)
          return {
            error: `Não encontrei um agente ativo @${handle} neste canal.`,
          };
        if (target.agent.id === parent.agentId)
          return { error: 'Você não pode delegar uma tarefa para si mesmo.' };
        if (parent.hop + 1 > CONVERSATION_MAX_HOPS)
          return {
            error: `Limite de repasses atingido nesta conversa (${CONVERSATION_MAX_HOPS}).`,
          };
        const [trigger] = await tx
          .select({
            id: schema.messages.id,
            rootMessageId: schema.messages.rootMessageId,
          })
          .from(schema.messages)
          .where(eq(schema.messages.id, parent.triggerMessageId));
        if (!trigger)
          return {
            error: 'A mensagem que iniciou a execução não existe mais.',
          };
        const rootMessageId = trigger.rootMessageId ?? trigger.id;
        await tx.execute(
          sql`select id from messages where id = ${rootMessageId} for update`,
        );
        // Um agente roda no máximo uma vez por mensagem de disparo (índice único); repetir o delegate da mesma mensagem é recusado aqui.
        const [sameTrigger] = await tx
          .select({ id: schema.agentRuns.id })
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.triggerMessageId, parent.triggerMessageId),
              eq(schema.agentRuns.agentId, target.agent.id),
            ),
          )
          .limit(1);
        if (sameTrigger)
          return {
            error: `@${handle} já foi acionado por esta mensagem.`,
          };
        const childRunId = newId();
        await tx.insert(schema.agentRuns).values({
          id: childRunId,
          orgId: parent.orgId,
          agentId: target.agent.id,
          channelId: parent.channelId,
          triggerMessageId: parent.triggerMessageId,
          status: 'queued',
          turnSeq: 1,
          hop: parent.hop + 1,
          eventDepth: parent.eventDepth,
          reason: 'handoff',
          parentRunId: parent.id,
          task: normalizedTask,
          transcript: { version: 1, turns: [] },
        });
        const seq = await nextStepSeq(tx, parent.id);
        const createdAt = clock();
        await tx.insert(schema.agentRunSteps).values({
          id: newId(),
          orgId: parent.orgId,
          runId: parent.id,
          seq,
          kind: 'delegate',
          data: {
            agent: target.agent.handle,
            task: normalizedTask,
            childRunId,
            turnSeq: ctx.turnSeq,
          },
          createdAt,
        });
        await queue.enqueue(tx, {
          name: 'agent_run.execute',
          payload: { runId: childRunId },
          jobKey: `run:${childRunId}:1`,
          priority: 1,
        });
        const step: StepDTO = {
          runId: parent.id,
          channelId: parent.channelId,
          taskId: parent.taskId,
          seq,
          kind: 'delegate',
          toolUseId: null,
          name: null,
          agent: target.agent.handle,
          task: normalizedTask,
          summary: `Delegou a @${target.agent.handle}: ${normalizedTask}`,
          ok: null,
          createdAt: createdAt.toISOString(),
        };
        return {
          childRunId,
          step,
          parentOrgId: parent.orgId,
          parentChannelId: parent.channelId,
          handle: target.agent.handle,
        };
      });
      if ('error' in outcome) return { content: outcome.error, isError: true };
      await events.publish({ type: 'run.step', step: outcome.step });
      await events.publish({
        type: 'run.updated',
        orgId: outcome.parentOrgId,
        channelId: outcome.parentChannelId,
        runId: outcome.childRunId,
      });
      return {
        content: `Delegado a @${outcome.handle}. O canal já mostra a delegação: termine o turno sem escrever nada; você receberá o resultado.`,
        isError: false,
      };
    }
    if (name !== 'ask_user')
      return {
        content: `Ferramenta desconhecida: ${req.name}. Use ask_user, stay_silent, delegate, send_message ou uma ferramenta disponível do CLI.`,
        isError: true,
      };
    const data = asRecord(req.input);
    const question = data.question;
    const options = data.options === undefined ? [] : data.options;
    if (
      typeof question !== 'string' ||
      question.trim().length < 1 ||
      Array.from(question).length > 4000 ||
      !Array.isArray(options) ||
      options.length > 6 ||
      options.some(
        (option) =>
          typeof option !== 'string' || Array.from(option).length > 200,
      )
    )
      return {
        content:
          'Pergunta inválida: use texto de 1 a 4000 caracteres e até 6 opções de até 200 caracteres.',
        isError: true,
      };
    const channelId = ctx.channelId;
    let askedMemberId = ctx.triggerMemberId;
    if (!askedMemberId) {
      const [run] = await db
        .select({ taskId: schema.agentRuns.taskId })
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
          ),
        );
      if (run?.taskId) {
        const [task] = await db
          .select({
            createdByMemberId: schema.tasks.createdByMemberId,
            assigneeMemberId: schema.tasks.assigneeMemberId,
          })
          .from(schema.tasks)
          .where(eq(schema.tasks.id, run.taskId));
        askedMemberId =
          task?.createdByMemberId ?? task?.assigneeMemberId ?? null;
      }
      if (!askedMemberId) {
        const [owner] = await db
          .select({ id: schema.members.id })
          .from(schema.members)
          .where(
            and(
              eq(schema.members.orgId, ctx.orgId),
              eq(schema.members.role, 'owner'),
            ),
          )
          .limit(1);
        askedMemberId = owner?.id ?? null;
      }
    }
    if (!askedMemberId)
      return {
        content:
          'Não há uma pessoa da organização para responder. Continue com as informações disponíveis.',
        isError: true,
      };
    const result = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            channelId
              ? eq(schema.agentRuns.channelId, channelId)
              : isNull(schema.agentRuns.channelId),
            eq(schema.agentRuns.status, 'running'),
          ),
        );
      if (!run || run.turnSeq !== ctx.turnSeq)
        return { status: 'invalid' as const };
      if ((await pendingCount(tx, ctx)) >= 3)
        return { status: 'limit' as const };
      const id = newId();
      const [row] = await tx
        .insert(schema.agentQuestions)
        .values({
          id,
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          channelId,
          askedMemberId,
          question: question.trim(),
          options: options as string[],
          expiresAt: new Date(clock().getTime() + DAY),
        })
        .returning();
      await insertStep(tx, ctx.orgId, ctx.runId, 'question', {
        questionId: id,
        status: 'pending',
        turnSeq: ctx.turnSeq,
      });
      return { status: 'created' as const, row };
    });
    if (result.status === 'invalid')
      return {
        content:
          'A execução não está ativa; continue sem enviar outra pergunta.',
        isError: true,
      };
    if (result.status === 'limit')
      return {
        content:
          'Você já pediu 3 coisas neste turno. Termine sua resposta agora explicando o que está esperando.',
        isError: true,
      };
    if (!result.row)
      return {
        content:
          'Não foi possível enviar a pergunta. Continue com as informações disponíveis.',
        isError: true,
      };
    const dto = await questionDTO(db, result.row);
    await events.publish({
      type: 'question.updated',
      orgId: ctx.orgId,
      channelId,
      taskId: dto.taskId,
      question: dto,
    });
    return {
      content:
        'Pergunta enviada. Termine sua resposta agora; a resposta chega depois.',
      isError: false,
    };
  }

  const screenEvent = (orgId: string, event: ScreenEvent) =>
    events.publish({ type: 'screen.event', orgId, event });

  function normalizeScreenInput(
    tool: ScreenApprovalTool,
    raw: Record<string, unknown>,
  ): { input: Record<string, unknown>; title: string; detail: string } | null {
    if (tool === 'desktop_session') {
      const requestedReason = cleanText(raw.requestedReason ?? raw.motivo, 200);
      return {
        input: { requestedReason },
        title: 'Sessão de desktop',
        detail: requestedReason,
      };
    }
    if (tool === 'desktop_dangerous') {
      const summary = cleanText(raw.summary, 300);
      if (!summary || !['key', 'type', 'app'].includes(String(raw.action)))
        return null;
      const bundleId =
        raw.action === 'app' &&
        typeof raw.bundleId === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(raw.bundleId)
          ? raw.bundleId
          : undefined;
      return {
        input: {
          action: raw.action,
          summary,
          ...(bundleId ? { bundleId } : {}),
        },
        title: summary,
        detail: `Ação perigosa no desktop (${String(raw.action)})${bundleId ? ` · app ${bundleId}` : ''}`,
      };
    }
    // O domínio vem sempre da URL (nunca do que o agente declara) e sai em punycode minúsculo.
    const parseHttp = (value: unknown) => {
      try {
        const url = new URL(String(value));
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        return {
          host: url.hostname.toLowerCase(),
          clean: `${url.origin}${url.pathname}`,
        };
      } catch {
        return null;
      }
    };
    const declaredMatches = (host: string) => {
      if (raw.domain === undefined || raw.domain === '') return true;
      if (typeof raw.domain !== 'string' || /[\s/:?#@\\]/.test(raw.domain))
        return false;
      try {
        return new URL(`http://${raw.domain}`).hostname.toLowerCase() === host;
      } catch {
        return false;
      }
    };
    if (tool === 'browser_navigate') {
      const target = parseHttp(raw.url);
      if (!target?.host || !declaredMatches(target.host)) return null;
      return {
        input: { domain: target.host, url: target.clean },
        title: `Abrir ${target.host}`,
        detail: target.clean,
      };
    }
    const action = parseHttp(raw.formAction);
    const fields = Array.isArray(raw.fields)
      ? raw.fields.slice(0, 50).map((field) => cleanText(field, 100))
      : null;
    if (!action?.host || !declaredMatches(action.host) || !fields) return null;
    return {
      input: { domain: action.host, formAction: action.clean, fields },
      title: `Enviar formulário em ${action.host}`,
      detail: `${action.clean}: ${fields.join(', ')}`,
    };
  }

  async function requestScreenApproval(
    ctx: TurnCtx,
    tool: ScreenApprovalTool,
    raw: Record<string, unknown>,
  ) {
    const normalized = normalizeScreenInput(tool, raw);
    if (!normalized) return { status: 'invalid' as const };
    const hash = actionHash(tool, normalized.input);
    const deciderScope = DESKTOP_APPROVAL_TOOLS.includes(tool)
      ? 'owner'
      : 'channel';
    const result = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            eq(schema.agentRuns.status, 'running'),
          ),
        );
      if (!run || run.turnSeq !== ctx.turnSeq)
        return { status: 'invalid' as const };
      if (tool === 'desktop_session') {
        const [live] = await tx
          .select({ id: schema.screenSessions.id })
          .from(schema.screenSessions)
          .where(
            and(
              eq(schema.screenSessions.agentId, ctx.agentId),
              eq(schema.screenSessions.kind, 'desktop'),
              isNull(schema.screenSessions.endedAt),
            ),
          );
        if (live) return { status: 'approved' as const };
      }
      const rows = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.actionHash, hash),
          ),
        )
        .orderBy(desc(schema.approvals.createdAt), desc(schema.approvals.id));
      const pending = rows.find((row) => row.status === 'pending');
      if (pending)
        return {
          status: 'approval_pending' as const,
          approval: pending,
          created: false,
        };
      const decided = rows.find(
        (row) => row.status !== 'pending' && !row.executedAt,
      );
      if (decided) {
        const [claimed] = await tx
          .update(schema.approvals)
          .set({ executedAt: clock() })
          .where(
            and(
              eq(schema.approvals.id, decided.id),
              isNull(schema.approvals.executedAt),
            ),
          )
          .returning({ id: schema.approvals.id });
        if (claimed)
          return {
            status: decided.status as 'approved' | 'denied' | 'expired',
          };
      }
      if ((await pendingCount(tx, ctx)) >= 3)
        return { status: 'limit' as const };
      const navWarning =
        tool === 'browser_navigate'
          ? unmentionedWarning(
              unmentionedHosts(
                [textField(normalized.input, 'domain')].filter(Boolean),
                await personTexts(tx, run),
              ),
            )
          : null;
      const id = newId();
      const [approval] = await tx
        .insert(schema.approvals)
        .values({
          id,
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          channelId: ctx.channelId,
          ...(navWarning ? { reason: navWarning, risk: 'high' } : {}),
          toolName: tool,
          input: normalized.input,
          actionHash: hash,
          title: normalized.title,
          detail: normalized.detail,
          deciderScope,
          expiresAt: new Date(clock().getTime() + SCREEN_APPROVAL_TTL),
        })
        .returning();
      await insertStep(tx, ctx.orgId, ctx.runId, 'approval', {
        approvalId: id,
        status: 'pending',
        turnSeq: ctx.turnSeq,
      });
      return { status: 'approval_pending' as const, approval, created: true };
    });
    if ('created' in result && result.created && result.approval) {
      const dto = await approvalDTO(db, result.approval);
      await events.publish({
        type: 'approval.updated',
        orgId: ctx.orgId,
        channelId: ctx.channelId,
        taskId: dto.taskId,
        approval: dto,
      });
    }
    return result;
  }

  async function agentFlags(ctx: TurnCtx) {
    const [flags] = await db
      .select({
        browserEnabled: schema.agents.browserEnabled,
        desktopEnabled: schema.agents.desktopEnabled,
        machineId: schema.agents.machineId,
      })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, ctx.agentId),
          eq(schema.agents.orgId, ctx.orgId),
        ),
      );
    return flags;
  }

  async function isVerifyRun(ctx: TurnCtx) {
    const [run] = await db
      .select({ reason: schema.agentRuns.reason })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, ctx.runId),
          eq(schema.agentRuns.orgId, ctx.orgId),
        ),
      );
    return run?.reason === 'verify';
  }
  const VERIFY_DENIED = {
    content: 'Execuções verify não usam navegador nem desktop.',
    isError: true,
  };

  /** Checagens comuns do pedido de sessão de desktop (ocupada, desligado, permissões). */
  async function desktopSessionPrecheck(ctx: TurnCtx) {
    const flags = await agentFlags(ctx);
    if (!flags?.desktopEnabled)
      return { error: 'desktop_not_enabled' } as const;
    const machine = await machineForAgent(db, ctx.orgId, flags.machineId);
    if (!desktopReady(machine?.capabilities as MachineCapabilities | null))
      return {
        error:
          'desktop_permissions_missing: o macOS precisa conceder Acessibilidade e Gravação de Tela ao runner.',
      } as const;
    const [own] = await db
      .select({ id: schema.screenSessions.id })
      .from(schema.screenSessions)
      .where(
        and(
          eq(schema.screenSessions.agentId, ctx.agentId),
          eq(schema.screenSessions.kind, 'desktop'),
          isNull(schema.screenSessions.endedAt),
        ),
      );
    if (own) return { own: true } as const;
    const [busy] = await db
      .select({ id: schema.screenSessions.id })
      .from(schema.screenSessions)
      .where(
        and(
          eq(schema.screenSessions.machineId, machine?.id ?? ''),
          eq(schema.screenSessions.kind, 'desktop'),
          isNull(schema.screenSessions.endedAt),
        ),
      );
    if (busy)
      return {
        error:
          'desktop_machine_busy: outro agente usa o desktop desta máquina agora. Tente de novo depois.',
      } as const;
    return { ok: true } as const;
  }

  async function callYardRequestApproval(ctx: TurnCtx, value: unknown) {
    if (await isVerifyRun(ctx)) return VERIFY_DENIED;
    const data = asRecord(value);
    const tool = data.tool_name;
    if (
      typeof tool !== 'string' ||
      !(SCREEN_APPROVAL_TOOLS as readonly string[]).includes(tool) ||
      !data.input ||
      typeof data.input !== 'object' ||
      Array.isArray(data.input)
    )
      return {
        content: 'Entrada inválida para yard_request_approval.',
        isError: true,
      };
    const flags = await agentFlags(ctx);
    if (tool.startsWith('browser_') && !flags?.browserEnabled)
      return { content: 'browser_disabled', isError: true };
    if (tool.startsWith('desktop_') && !flags?.desktopEnabled)
      return { content: 'desktop_not_enabled', isError: true };
    if (tool === 'desktop_session') {
      const check = await desktopSessionPrecheck(ctx);
      if ('error' in check) return { content: check.error, isError: true };
    }
    const result = await requestScreenApproval(
      ctx,
      tool as ScreenApprovalTool,
      asRecord(data.input),
    );
    if (result.status === 'invalid')
      return {
        content: 'Entrada inválida ou execução inativa para este pedido.',
        isError: true,
      };
    if (result.status === 'limit')
      return {
        content:
          'Você já pediu 3 coisas neste turno. Termine sua resposta agora explicando o que está esperando.',
        isError: true,
      };
    const approvalId =
      'approval' in result && result.approval ? result.approval.id : undefined;
    return {
      content: JSON.stringify({
        status: result.status,
        ...(approvalId ? { approvalId } : {}),
      }),
      isError: false,
    };
  }

  async function callDesktopRequestSession(ctx: TurnCtx, value: unknown) {
    if (await isVerifyRun(ctx)) return VERIFY_DENIED;
    const motivo = strictText(asRecord(value).motivo, 500);
    if (!motivo)
      return {
        content: 'Entrada inválida: informe motivo com 1 a 500 caracteres.',
        isError: true,
      };
    const check = await desktopSessionPrecheck(ctx);
    if ('error' in check) return { content: check.error, isError: true };
    if ('own' in check)
      return {
        content:
          'Você já tem uma sessão de desktop ativa. Use as ferramentas desktop_*.',
        isError: false,
      };
    const result = await requestScreenApproval(ctx, 'desktop_session', {
      requestedReason: motivo,
    });
    if (result.status === 'approval_pending')
      return { content: APPROVAL_PENDING_TEXT, isError: true };
    if (result.status === 'approved')
      return {
        content: 'Sessão de desktop já aprovada. Use as ferramentas desktop_*.',
        isError: false,
      };
    if (result.status === 'denied' || result.status === 'expired')
      return {
        content: `Pedido de sessão de desktop ${result.status === 'denied' ? 'negado' : 'expirado'}; siga sem o desktop.`,
        isError: true,
      };
    return {
      content:
        result.status === 'limit'
          ? 'Você já pediu 3 coisas neste turno. Termine sua resposta agora explicando o que está esperando.'
          : 'A execução não está ativa; não tente repetir a chamada.',
      isError: true,
    };
  }

  async function callRequestHumanHelp(ctx: TurnCtx, value: unknown) {
    if (await isVerifyRun(ctx)) return VERIFY_DENIED;
    const motivo = strictText(asRecord(value).motivo, 500);
    if (!motivo)
      return {
        content: 'Entrada inválida: informe motivo com 1 a 500 caracteres.',
        isError: true,
      };
    const flags = await agentFlags(ctx);
    if (!flags?.browserEnabled && !flags?.desktopEnabled)
      return {
        content: 'request_human_help exige navegador ou desktop ligado.',
        isError: true,
      };
    const now = clock();
    const created = await db.transaction(async (tx) => {
      await lockRun(tx, ctx.runId);
      const [run] = await tx
        .select({ turnSeq: schema.agentRuns.turnSeq })
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, ctx.runId),
            eq(schema.agentRuns.orgId, ctx.orgId),
            eq(schema.agentRuns.agentId, ctx.agentId),
            eq(schema.agentRuns.status, 'running'),
          ),
        );
      if (!run || run.turnSeq !== ctx.turnSeq) return 'inactive' as const;
      const rows = await tx
        .insert(schema.runHumanHelp)
        .values({
          id: newId(),
          orgId: ctx.orgId,
          runId: ctx.runId,
          agentId: ctx.agentId,
          motivo,
          requestedAt: now,
          expiresAt: new Date(now.getTime() + HELP_TTL),
        })
        .onConflictDoNothing()
        .returning({ id: schema.runHumanHelp.id });
      return rows.length ? ('created' as const) : ('exists' as const);
    });
    if (created === 'inactive')
      return {
        content: 'A execução não está ativa; continue sem pedir ajuda.',
        isError: true,
      };
    if (created === 'exists')
      return {
        content: 'Já existe um pedido de ajuda pendente nesta execução.',
        isError: true,
      };
    await screenEvent(ctx.orgId, {
      type: 'browser.help.requested',
      orgId: ctx.orgId,
      runId: ctx.runId,
      agentId: ctx.agentId,
      motivo,
      at: now.toISOString(),
    });
    return {
      content: JSON.stringify({ status: 'waiting_human' }),
      isError: false,
    };
  }

  async function denyScreenApprovals(
    orgId: string,
    runId: string,
    reason: string,
  ) {
    const text = SYSTEM_REASONS[reason] ?? reason;
    const result = await db.transaction(async (tx) => {
      await lockRun(tx, runId);
      const rows = await tx
        .update(schema.approvals)
        .set({ status: 'denied', systemReason: text, decidedAt: clock() })
        .where(
          and(
            eq(schema.approvals.orgId, orgId),
            eq(schema.approvals.runId, runId),
            eq(schema.approvals.status, 'pending'),
            inArray(schema.approvals.toolName, DESKTOP_APPROVAL_TOOLS),
          ),
        )
        .returning();
      const runChange = rows.length ? await resumeIfReady(tx, runId) : null;
      return { rows, runChange };
    });
    for (const row of result.rows) {
      const dto = await approvalDTO(db, row);
      await events.publish({
        type: 'approval.updated',
        orgId,
        channelId: dto.channelId,
        taskId: dto.taskId,
        approval: dto,
      });
    }
    if (result.runChange)
      await events.publish({
        type: 'run.updated',
        orgId: result.runChange.orgId,
        channelId: result.runChange.channelId,
        runId: result.runChange.id,
        ...(result.runChange.taskId ? { taskId: result.runChange.taskId } : {}),
      });
    return result.rows.length;
  }

  async function resolveHelp(input: {
    orgId: string;
    runId: string;
    outcome: 'resolved' | 'cancelled';
  }) {
    const result = await db.transaction(async (tx) => {
      await lockRun(tx, input.runId);
      const [help] = await tx
        .update(schema.runHumanHelp)
        .set({ status: input.outcome, resolvedAt: clock() })
        .where(
          and(
            eq(schema.runHumanHelp.orgId, input.orgId),
            eq(schema.runHumanHelp.runId, input.runId),
            eq(schema.runHumanHelp.status, 'pending'),
          ),
        )
        .returning();
      if (!help) return null;
      let runChange: {
        id: string;
        orgId: string;
        channelId: string | null;
        taskId: string | null;
      } | null = null;
      if (input.outcome === 'resolved') {
        const [updated] = await tx
          .update(schema.agentRuns)
          .set({
            status: 'queued',
            heartbeatAt: nextRunHeartbeat(clock),
            turnSeq: sql`${schema.agentRuns.turnSeq} + 1`,
          })
          .where(
            and(
              eq(schema.agentRuns.id, input.runId),
              eq(schema.agentRuns.status, 'waiting_human'),
            ),
          )
          .returning({
            turnSeq: schema.agentRuns.turnSeq,
            orgId: schema.agentRuns.orgId,
            channelId: schema.agentRuns.channelId,
            taskId: schema.agentRuns.taskId,
          });
        if (updated) {
          await queue.enqueue(tx, {
            name: 'agent_run.execute',
            payload: { runId: input.runId },
            jobKey: `run:${input.runId}:${updated.turnSeq}`,
            priority: 0,
          });
          runChange = {
            id: input.runId,
            orgId: updated.orgId,
            channelId: updated.channelId,
            taskId: updated.taskId,
          };
        }
      }
      return { help, runChange };
    });
    if (!result) return null;
    await screenEvent(input.orgId, {
      type: 'browser.help.resolved',
      orgId: input.orgId,
      runId: input.runId,
      agentId: result.help.agentId,
      outcome: input.outcome,
    });
    if (result.runChange)
      await events.publish({
        type: 'run.updated',
        orgId: result.runChange.orgId,
        channelId: result.runChange.channelId,
        runId: result.runChange.id,
        ...(result.runChange.taskId ? { taskId: result.runChange.taskId } : {}),
      });
    return result;
  }

  async function expireHelps() {
    const now = clock();
    const due = await db
      .select()
      .from(schema.runHumanHelp)
      .where(
        and(
          eq(schema.runHumanHelp.status, 'pending'),
          lte(schema.runHumanHelp.expiresAt, now),
        ),
      );
    let count = 0;
    for (const candidate of due) {
      const result = await db.transaction(async (tx) => {
        await lockRun(tx, candidate.runId);
        const [help] = await tx
          .update(schema.runHumanHelp)
          .set({ status: 'timeout', resolvedAt: now })
          .where(
            and(
              eq(schema.runHumanHelp.id, candidate.id),
              eq(schema.runHumanHelp.status, 'pending'),
            ),
          )
          .returning();
        if (!help) return null;
        const [run] = await tx
          .update(schema.agentRuns)
          .set({
            status: 'failed',
            errorCode: 'help_timeout',
            errorMessage: 'Human help timed out after 30 minutes',
            finishedAt: now,
            heartbeatAt: nextRunHeartbeat(clock),
          })
          .where(
            and(
              eq(schema.agentRuns.id, candidate.runId),
              inArray(schema.agentRuns.status, [
                'queued',
                'running',
                'waiting_approval',
                'waiting_input',
                'waiting_agents',
                'waiting_human',
              ]),
            ),
          )
          .returning({
            orgId: schema.agentRuns.orgId,
            channelId: schema.agentRuns.channelId,
            taskId: schema.agentRuns.taskId,
          });
        const publisher = run ? await closeRun(tx, candidate.runId) : null;
        return { help, run, publisher };
      });
      if (!result) continue;
      count++;
      await screenEvent(candidate.orgId, {
        type: 'browser.help.resolved',
        orgId: candidate.orgId,
        runId: candidate.runId,
        agentId: candidate.agentId,
        outcome: 'timeout',
      });
      await result.publisher?.();
      if (result.run)
        await events.publish({
          type: 'run.updated',
          orgId: result.run.orgId,
          channelId: result.run.channelId,
          runId: candidate.runId,
          ...(result.run.taskId ? { taskId: result.run.taskId } : {}),
        });
    }
    return count;
  }

  async function decideApproval(input: {
    orgId: string;
    approvalId: string;
    memberId: string;
    decision: 'approve' | 'deny';
    rememberRule?: string;
    validity?: Validity;
  }) {
    if (!['approve', 'deny'].includes(input.decision))
      throw new GatewayError('ValidationError', 'Invalid decision');
    if (
      input.rememberRule !== undefined &&
      (input.decision !== 'deny' ||
        containsRuleControl(input.rememberRule.trim()) ||
        !input.rememberRule.trim() ||
        Array.from(input.rememberRule.trim()).length > 500)
    )
      throw new GatewayError('ValidationError', 'Invalid remembered rule');
    const result = await db.transaction(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.id, input.approvalId),
            eq(schema.approvals.orgId, input.orgId),
          ),
        );
      if (!candidate) throw new GatewayError('NotFound', 'Approval not found');
      await lockRun(tx, candidate.runId);
      const [row] = await tx
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.id, candidate.id));
      if (!row) throw new GatewayError('NotFound', 'Approval not found');
      if (row.toolName === 'add_rule' && input.rememberRule !== undefined)
        throw new GatewayError(
          'ValidationError',
          'An add_rule approval cannot save a separate rule when denied',
        );
      const [member] = await tx
        .select()
        .from(schema.members)
        .where(
          and(
            eq(schema.members.id, input.memberId),
            eq(schema.members.orgId, row.orgId),
          ),
        );
      const [run] = await tx
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, row.runId));
      const [trigger] = run
        ? await tx
            .select()
            .from(schema.messages)
            .where(eq(schema.messages.id, run.triggerMessageId))
        : [];
      const [channelVisibility] =
        member && row.toolName === 'add_rule' && row.channelId
          ? await tx
              .select({ id: schema.channelMembers.id })
              .from(schema.channelMembers)
              .where(
                and(
                  eq(schema.channelMembers.orgId, row.orgId),
                  eq(schema.channelMembers.channelId, row.channelId),
                  eq(schema.channelMembers.memberId, member.id),
                ),
              )
          : [];
      const ownerOnly = row.deciderScope === 'owner';
      const canDecide =
        member &&
        (ownerOnly
          ? member.role === 'owner'
          : row.toolName === 'add_rule'
            ? Boolean(channelVisibility)
            : member.role === 'owner' ||
              trigger?.authorMemberId === member.id ||
              Boolean(
                run?.taskId &&
                  (await memberCanSeeTask(
                    tx,
                    input.orgId,
                    member.id,
                    run.taskId,
                  )),
              ));
      if (!canDecide)
        throw new GatewayError(
          'Forbidden',
          ownerOnly ? 'not_owner' : 'Member cannot decide this approval',
        );
      if (row.toolName === MCP_ELICITATION_APPROVAL_TYPE) {
        const elicitation = asRecord(row.input);
        if (
          !liveMcpElicitations.get(row.id)?.() ||
          run?.status !== 'running' ||
          run.turnSeq !== elicitation.turnSeq
        ) {
          const [expired] = await tx
            .update(schema.approvals)
            .set({
              status: 'expired',
              reason: MCP_ELICITATION_REASONS.notReceived,
              systemReason: MCP_ELICITATION_REPORTED.notReceived,
            })
            .where(
              and(
                eq(schema.approvals.id, row.id),
                eq(schema.approvals.toolName, MCP_ELICITATION_APPROVAL_TYPE),
                eq(schema.approvals.status, 'pending'),
              ),
            )
            .returning();
          return {
            row: expired ?? row,
            runChange: null,
            agentId: run?.agentId,
            ruleId: undefined,
            conflict: 'expired',
            desktopSession: null,
          };
        }
      }
      if (row.status === 'expired') {
        throw new GatewayError('Conflict', 'expired');
      }
      if (row.status !== 'pending')
        throw new GatewayError('Conflict', 'already_decided');
      if (row.expiresAt.getTime() <= clock().getTime())
        throw new GatewayError('Conflict', 'expired');
      const isScreenTool = (
        SCREEN_APPROVAL_TOOLS as readonly string[]
      ).includes(row.toolName);
      if (
        (isScreenTool || row.toolName === MCP_ELICITATION_APPROVAL_TYPE) &&
        input.rememberRule !== undefined
      )
        throw new GatewayError(
          'ValidationError',
          'Screen and MCP elicitation approvals cannot save a rule',
        );
      const needsValidity =
        row.toolName === 'desktop_session' && input.decision === 'approve';
      if (
        needsValidity
          ? !['15m', '1h', 'run'].includes(String(input.validity))
          : input.validity !== undefined
      )
        throw new GatewayError(
          'ValidationError',
          needsValidity
            ? 'validity is required when approving a desktop session'
            : 'validity only applies when approving a desktop session',
        );
      let desktopConflict: string | null = null;
      let desktopSession: Awaited<
        ReturnType<typeof createDesktopSessionTx>
      > | null = null;
      if (
        input.decision === 'approve' &&
        DESKTOP_APPROVAL_TOOLS.includes(row.toolName)
      ) {
        const [agent] = await tx
          .select()
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.id, row.agentId),
              eq(schema.agents.orgId, row.orgId),
            ),
          );
        const machine = agent?.desktopEnabled
          ? await machineForAgent(tx, row.orgId, agent.machineId)
          : null;
        if (!agent?.desktopEnabled || !machine)
          desktopConflict = 'desktop_disabled';
        else if (
          !desktopReady(machine.capabilities as MachineCapabilities | null)
        )
          desktopConflict = 'desktop_permissions_missing';
        else if (needsValidity) {
          try {
            desktopSession = await createDesktopSessionTx(
              tx,
              {
                orgId: row.orgId,
                runId: row.runId,
                agentId: row.agentId,
                machineId: machine.id,
                approvalId: row.id,
                validity: input.validity as Validity,
                taskId: run?.taskId ?? null,
              },
              clock(),
            );
          } catch (error) {
            if (!(error instanceof ScreenError)) throw error;
            desktopConflict = error.code;
          }
        }
      }
      if (desktopConflict) {
        const [denied] = await tx
          .update(schema.approvals)
          .set({
            status: 'denied',
            decidedByMemberId: input.memberId,
            decidedAt: clock(),
            systemReason: SYSTEM_REASONS[desktopConflict] ?? desktopConflict,
          })
          .where(
            and(
              eq(schema.approvals.id, row.id),
              eq(schema.approvals.status, 'pending'),
            ),
          )
          .returning();
        const runChange = await resumeIfReady(tx, row.runId);
        return {
          row: denied ?? row,
          runChange,
          agentId: run?.agentId,
          ruleId: undefined,
          conflict: desktopConflict,
          desktopSession: null,
        };
      }
      const [updated] = await tx
        .update(schema.approvals)
        .set({
          status: input.decision === 'approve' ? 'approved' : 'denied',
          decidedByMemberId: input.memberId,
          decidedAt: clock(),
          ...(needsValidity ? { validity: input.validity as Validity } : {}),
        })
        .where(
          and(
            eq(schema.approvals.id, row.id),
            eq(schema.approvals.status, 'pending'),
            gt(schema.approvals.expiresAt, clock()),
          ),
        )
        .returning();
      if (!updated)
        throw new GatewayError(
          'Conflict',
          row.expiresAt.getTime() <= clock().getTime()
            ? 'expired'
            : 'already_decided',
        );
      let ruleId: string | undefined;
      if (input.rememberRule) {
        if (!run) throw new GatewayError('NotFound', 'Approval run not found');
        await tx.execute(
          sql`select id from agents where id = ${run.agentId} and org_id = ${input.orgId} for update`,
        );
        const [count] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.agentRules)
          .where(
            and(
              eq(schema.agentRules.orgId, input.orgId),
              eq(schema.agentRules.agentId, run.agentId),
            ),
          );
        if ((count?.count ?? 0) >= 50)
          throw new GatewayError(
            'RuleLimit',
            'Agent has reached the 50 rule limit',
          );
        ruleId = newId();
        await tx.insert(schema.agentRules).values({
          id: ruleId,
          orgId: input.orgId,
          agentId: run.agentId,
          text: input.rememberRule.trim(),
          authorMemberId: input.memberId,
          source: 'approval_denial',
          sourceId: row.id,
        });
      }
      if (row.toolName === 'add_rule' && input.decision === 'approve') {
        const data = asRecord(row.input);
        const trimmedText =
          typeof data.text === 'string' ? data.text.trim() : '';
        if (
          !trimmedText ||
          containsRuleControl(trimmedText) ||
          Array.from(trimmedText).length > 500 ||
          Object.keys(data).some((key) => key !== 'text')
        )
          throw new GatewayError(
            'ValidationError',
            'Invalid add_rule approval input',
          );
        if (!run) throw new GatewayError('NotFound', 'Approval run not found');
        await tx.execute(
          sql`select id from agents where id = ${run.agentId} and org_id = ${input.orgId} for update`,
        );
        const [count] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.agentRules)
          .where(
            and(
              eq(schema.agentRules.orgId, input.orgId),
              eq(schema.agentRules.agentId, run.agentId),
            ),
          );
        if ((count?.count ?? 0) >= 50)
          throw new GatewayError(
            'RuleLimit',
            'Agent has reached the 50 rule limit',
          );
        ruleId = newId();
        await tx.insert(schema.agentRules).values({
          id: ruleId,
          orgId: input.orgId,
          agentId: run.agentId,
          text: trimmedText,
          authorMemberId: input.memberId,
          source: 'add_rule',
          sourceId: row.id,
        });
      }
      const runChange = await resumeIfReady(tx, row.runId);
      return {
        row: updated,
        runChange,
        agentId: run?.agentId,
        ruleId,
        conflict: null as string | null,
        desktopSession,
      };
    });
    const dto = await approvalDTO(db, result.row);
    await events.publish({
      type: 'approval.updated',
      orgId: input.orgId,
      channelId: dto.channelId,
      taskId: dto.taskId,
      approval: dto,
    });
    if (result.ruleId && result.agentId)
      await events.publish({
        type: 'agent.rule.updated',
        orgId: input.orgId,
        agentId: result.agentId,
        ruleId: result.ruleId,
      });
    if (result.runChange)
      await events.publish({
        type: 'run.updated',
        orgId: result.runChange.orgId,
        channelId: result.runChange.channelId,
        runId: result.runChange.id,
        ...(result.runChange.taskId ? { taskId: result.runChange.taskId } : {}),
      });
    if (result.desktopSession?.created)
      await screenEvent(input.orgId, {
        type: 'desktop.session.started',
        orgId: input.orgId,
        runId: result.row.runId,
        agentId: result.row.agentId,
        sessionId: result.desktopSession.row.id,
        ...(result.desktopSession.row.expiresAt
          ? { expiresAt: result.desktopSession.row.expiresAt.toISOString() }
          : {}),
      });
    if (result.conflict) throw new GatewayError('Conflict', result.conflict);
    return dto;
  }

  async function answerQuestion(input: {
    orgId: string;
    questionId: string;
    memberId: string;
    answer: string;
  }) {
    if (
      typeof input.answer !== 'string' ||
      !input.answer.trim() ||
      Array.from(input.answer).length > 4000
    )
      throw new GatewayError('ValidationError', 'Invalid answer');
    const result = await db.transaction(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(schema.agentQuestions)
        .where(
          and(
            eq(schema.agentQuestions.id, input.questionId),
            eq(schema.agentQuestions.orgId, input.orgId),
          ),
        );
      if (!candidate) throw new GatewayError('NotFound', 'Question not found');
      await lockRun(tx, candidate.runId);
      const [row] = await tx
        .select()
        .from(schema.agentQuestions)
        .where(eq(schema.agentQuestions.id, candidate.id));
      if (!row) throw new GatewayError('NotFound', 'Question not found');
      const [membership] = row.channelId
        ? await tx
            .select({ id: schema.channelMembers.id })
            .from(schema.channelMembers)
            .where(
              and(
                eq(schema.channelMembers.channelId, row.channelId),
                eq(schema.channelMembers.memberId, input.memberId),
              ),
            )
        : [];
      const [run] = await tx
        .select({ taskId: schema.agentRuns.taskId })
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, row.runId));
      const canSeeTask =
        run?.taskId &&
        (await memberCanSeeTask(tx, input.orgId, input.memberId, run.taskId));
      if (!membership && !canSeeTask)
        throw new GatewayError('Forbidden', 'Member is not in the channel');
      if (row.status === 'expired') {
        throw new GatewayError('Conflict', 'expired');
      }
      if (row.status !== 'pending')
        throw new GatewayError('Conflict', 'already_answered');
      if (row.expiresAt.getTime() <= clock().getTime())
        throw new GatewayError('Conflict', 'expired');
      const [updated] = await tx
        .update(schema.agentQuestions)
        .set({
          status: 'answered',
          answer: input.answer.trim(),
          answeredByMemberId: input.memberId,
          answeredAt: clock(),
        })
        .where(
          and(
            eq(schema.agentQuestions.id, row.id),
            eq(schema.agentQuestions.status, 'pending'),
            gt(schema.agentQuestions.expiresAt, clock()),
          ),
        )
        .returning();
      if (!updated)
        throw new GatewayError(
          'Conflict',
          row.expiresAt.getTime() <= clock().getTime()
            ? 'expired'
            : 'already_answered',
        );
      const runChange = await resumeIfReady(tx, row.runId);
      return { row: updated, runChange };
    });
    const dto = await questionDTO(db, result.row);
    await events.publish({
      type: 'question.updated',
      orgId: input.orgId,
      channelId: dto.channelId,
      taskId: dto.taskId,
      question: dto,
    });
    if (result.runChange)
      await events.publish({
        type: 'run.updated',
        orgId: result.runChange.orgId,
        channelId: result.runChange.channelId,
        runId: result.runChange.id,
        ...(result.runChange.taskId ? { taskId: result.runChange.taskId } : {}),
      });
    return dto;
  }

  async function expirePending() {
    const now = clock();
    const expiredApprovals = await db
      .select()
      .from(schema.approvals)
      .where(
        and(
          eq(schema.approvals.status, 'pending'),
          lte(schema.approvals.expiresAt, now),
        ),
      );
    const expiredQuestions = await db
      .select()
      .from(schema.agentQuestions)
      .where(
        and(
          eq(schema.agentQuestions.status, 'pending'),
          lte(schema.agentQuestions.expiresAt, now),
        ),
      );
    let count = 0;
    for (const candidate of expiredApprovals) {
      const result = await db.transaction(async (tx) => {
        await lockRun(tx, candidate.runId);
        const rows = await tx
          .update(schema.approvals)
          .set({ status: 'expired' })
          .where(
            and(
              eq(schema.approvals.id, candidate.id),
              eq(schema.approvals.status, 'pending'),
              lte(schema.approvals.expiresAt, now),
            ),
          )
          .returning();
        const runChange = rows[0]
          ? await resumeIfReady(tx, candidate.runId)
          : null;
        return { row: rows[0], runChange };
      });
      const updated = result.row;
      if (updated) {
        count++;
        const approval = await approvalDTO(db, updated);
        await events.publish({
          type: 'approval.updated',
          orgId: updated.orgId,
          channelId: updated.channelId,
          taskId: approval.taskId,
          approval,
        });
        if (result.runChange)
          await events.publish({
            type: 'run.updated',
            orgId: result.runChange.orgId,
            channelId: result.runChange.channelId,
            runId: result.runChange.id,
            ...(result.runChange.taskId
              ? { taskId: result.runChange.taskId }
              : {}),
          });
      }
    }
    for (const candidate of expiredQuestions) {
      const result = await db.transaction(async (tx) => {
        await lockRun(tx, candidate.runId);
        const rows = await tx
          .update(schema.agentQuestions)
          .set({ status: 'expired' })
          .where(
            and(
              eq(schema.agentQuestions.id, candidate.id),
              eq(schema.agentQuestions.status, 'pending'),
              lte(schema.agentQuestions.expiresAt, now),
            ),
          )
          .returning();
        const runChange = rows[0]
          ? await resumeIfReady(tx, candidate.runId)
          : null;
        return { row: rows[0], runChange };
      });
      const updated = result.row;
      if (updated) {
        count++;
        const question = await questionDTO(db, updated);
        await events.publish({
          type: 'question.updated',
          orgId: updated.orgId,
          channelId: updated.channelId,
          taskId: question.taskId,
          question,
        });
        if (result.runChange)
          await events.publish({
            type: 'run.updated',
            orgId: result.runChange.orgId,
            channelId: result.runChange.channelId,
            runId: result.runChange.id,
            ...(result.runChange.taskId
              ? { taskId: result.runChange.taskId }
              : {}),
          });
      }
    }
    return count;
  }

  /**
   * Expire pending items inside the caller's transaction. The caller must invoke the returned
   * publisher only after that transaction commits; this keeps notifications out of rollbacks.
   */
  async function closeRun(tx: Tx, runId: string): Promise<() => Promise<void>> {
    await lockRun(tx, runId);
    const [run] = await tx
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    if (!run || !['done', 'failed', 'canceled'].includes(run.status))
      return async () => {};
    clearCLIGrants(runId);
    const deniedDesktop = await tx
      .update(schema.approvals)
      .set({
        status: 'denied',
        systemReason: SYSTEM_REASONS.run_ended ?? null,
        decidedAt: clock(),
      })
      .where(
        and(
          eq(schema.approvals.runId, runId),
          eq(schema.approvals.status, 'pending'),
          inArray(schema.approvals.toolName, DESKTOP_APPROVAL_TOOLS),
        ),
      )
      .returning();
    const expiredOthers = await tx
      .update(schema.approvals)
      .set({ status: 'expired' })
      .where(
        and(
          eq(schema.approvals.runId, runId),
          eq(schema.approvals.status, 'pending'),
        ),
      )
      .returning();
    const approvals = [...deniedDesktop, ...expiredOthers];
    const cancelledHelp = await tx
      .update(schema.runHumanHelp)
      .set({ status: 'cancelled', resolvedAt: clock() })
      .where(
        and(
          eq(schema.runHumanHelp.runId, runId),
          eq(schema.runHumanHelp.status, 'pending'),
        ),
      )
      .returning();
    const questions = await tx
      .update(schema.agentQuestions)
      .set({ status: 'expired' })
      .where(
        and(
          eq(schema.agentQuestions.runId, runId),
          eq(schema.agentQuestions.status, 'pending'),
        ),
      )
      .returning();
    const children = await tx
      .select({
        id: schema.agentRuns.id,
        orgId: schema.agentRuns.orgId,
        channelId: schema.agentRuns.channelId,
        taskId: schema.agentRuns.taskId,
      })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.parentRunId, runId),
          inArray(schema.agentRuns.status, [...ACTIVE_RUN_STATUSES]),
        ),
      )
      .orderBy(schema.agentRuns.id)
      .for('update');
    const canceledChildren: typeof children = [];
    const childPublishers: Array<() => Promise<void>> = [];
    for (const child of children) {
      const [canceled] = await tx
        .update(schema.agentRuns)
        .set({
          status: 'canceled',
          heartbeatAt: nextRunHeartbeat(clock),
          errorCode: 'canceled',
          errorMessage: 'Parent run canceled',
          finishedAt: clock(),
        })
        .where(
          and(
            eq(schema.agentRuns.id, child.id),
            inArray(schema.agentRuns.status, [...ACTIVE_RUN_STATUSES]),
          ),
        )
        .returning({ id: schema.agentRuns.id });
      if (!canceled) continue;
      childPublishers.push(await closeRun(tx, child.id));
      canceledChildren.push(child);
    }
    return async () => {
      try {
        await deps.endRunSessions?.(run.orgId, runId, 'run_ended');
      } catch {
        /* a varredura de 30 s encerra o que sobrar */
      }
      for (const row of approvals) {
        const approval = await approvalDTO(db, row);
        await events.publish({
          type: 'approval.updated',
          orgId: row.orgId,
          channelId: row.channelId,
          taskId: approval.taskId,
          approval,
        });
      }
      for (const row of questions) {
        const question = await questionDTO(db, row);
        await events.publish({
          type: 'question.updated',
          orgId: row.orgId,
          channelId: row.channelId,
          taskId: question.taskId,
          question,
        });
      }
      for (const help of cancelledHelp)
        await screenEvent(help.orgId, {
          type: 'browser.help.resolved',
          orgId: help.orgId,
          runId: help.runId,
          agentId: help.agentId,
          outcome: 'cancelled',
        });
      for (const publish of childPublishers) await publish();
      for (const child of canceledChildren)
        await events.publish({
          type: 'run.updated',
          orgId: child.orgId,
          channelId: child.channelId,
          runId: child.id,
          ...(child.taskId ? { taskId: child.taskId } : {}),
        });
    };
  }

  return {
    listTools,
    permission,
    requestMcpElicitation,
    mcpElicitationResult,
    authorizeCLI,
    clearCLIGrants,
    call,
    decideApproval,
    answerQuestion,
    expirePending,
    closeRun,
    denyScreenApprovals,
    resolveHelp,
    expireHelps,
  };
}
