import type { AppErrorCode } from '../core/result.js';
import type { FetchPort, OutputPort, PromptChoice, PromptPort, TtyPort } from '../core/dependencies.js';
import {
  listSelectableNodes,
  switchNode,
  type SelectableNodes
} from '../core/mihomo-api.js';

export interface NodeCommandDependencies {
  fetch: FetchPort;
  output: OutputPort;
  tty: TtyPort;
  prompt: PromptPort;
  showStatus?: () => Promise<void>;
}

export class NodeCommandError extends Error {
  readonly exitCode = 1;

  constructor(
    readonly code: AppErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export async function handleNodeList(
  deps: NodeCommandDependencies,
  keyword?: string,
): Promise<void> {
  const result = await listSelectableNodes(deps.fetch);

  if (!result.ok) {
    fail(deps, result.error.code, result.error.message);
  }

  deps.output.info(formatNodeList(result.value, keyword));
}

export async function handleNodeUse(
  deps: NodeCommandDependencies,
  nodeName: string,
): Promise<void> {
  const nodesResult = await listSelectableNodes(deps.fetch);

  if (!nodesResult.ok) {
    fail(deps, nodesResult.error.code, nodesResult.error.message);
  }

  const selection = nodesResult.value;
  if (!selection.nodes.includes(nodeName)) {
    fail(deps, 'NOT_FOUND', `策略组 ${selection.group} 中不存在节点：${nodeName}`);
  }

  const switchResult = await switchNode({
    fetch: deps.fetch,
    group: selection.group,
    node: nodeName
  });

  if (!switchResult.ok) {
    fail(deps, switchResult.error.code, switchResult.error.message);
  }

  deps.output.info(`已将 ${selection.group} 切换到 ${nodeName}`);
  await showStatusAfterSwitch(deps);
}

export async function handleNodeCommand(deps: NodeCommandDependencies): Promise<void> {
  if (!deps.tty.stdin || !deps.tty.stdout) {
    const message = [
      'TTY_REQUIRED: 非 TTY 环境需要使用明确子命令。',
      '可用的纯 CLI 替代命令：',
      'mihomoctl node list [关键词]',
      'mihomoctl node use <节点名>'
    ].join('\n');

    deps.output.error(message);
    throw new NodeCommandError('TTY_REQUIRED', message);
  }

  const nodesResult = await listSelectableNodes(deps.fetch);

  if (!nodesResult.ok) {
    fail(deps, nodesResult.error.code, nodesResult.error.message);
  }

  const selection = nodesResult.value;
  const selectedNode = await deps.prompt.search<string>(
    `选择 ${selection.group} 节点`,
    (term) => toPromptChoices(filterNodes(selection.nodes, term), selection.current)
  );

  await switchSelectedNode(deps, selection, selectedNode);
}

function formatNodeList(selection: SelectableNodes, keyword: string | undefined): string {
  const nodes = filterNodes(selection.nodes, keyword);
  const lines = [
    `策略组：${selection.group}`,
    `当前节点：${selection.current}`,
    '可选节点：'
  ];

  if (nodes.length === 0) {
    lines.push('  未找到匹配节点');
    return lines.join('\n');
  }

  for (const node of nodes) {
    lines.push(formatNodeLine(node, selection.current));
  }

  return lines.join('\n');
}

function filterNodes(nodes: readonly string[], keyword: string | undefined): readonly string[] {
  if (keyword === undefined || keyword.length === 0) {
    return nodes;
  }

  const normalizedKeyword = keyword.toLowerCase();
  return nodes.filter((node) => node.toLowerCase().includes(normalizedKeyword));
}

function formatNodeLine(node: string, current: string): string {
  if (node === current) {
    return `* ${node}（当前）`;
  }

  return `  ${node}`;
}

function toPromptChoices(
  nodes: readonly string[],
  current: string,
): readonly PromptChoice<string>[] {
  return nodes.map((node) => ({
    name: node === current ? `${node}（当前）` : node,
    value: node
  }));
}

async function switchSelectedNode(
  deps: NodeCommandDependencies,
  selection: SelectableNodes,
  nodeName: string,
): Promise<void> {
  const switchResult = await switchNode({
    fetch: deps.fetch,
    group: selection.group,
    node: nodeName
  });

  if (!switchResult.ok) {
    fail(deps, switchResult.error.code, switchResult.error.message);
  }

  deps.output.info(`已将 ${selection.group} 切换到 ${nodeName}`);
  await showStatusAfterSwitch(deps);
}

async function showStatusAfterSwitch(deps: NodeCommandDependencies): Promise<void> {
  if (deps.showStatus !== undefined) {
    await deps.showStatus();
  }
}

function fail(deps: NodeCommandDependencies, code: AppErrorCode, message: string): never {
  deps.output.error(`${code}: ${message}`);
  throw new NodeCommandError(code, message);
}
