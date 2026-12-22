/**
 * The rules of a strategy as a tree you can read: for each side the entry and the exit rules
 * (ALL / ANY groups with a line to their parts), the stop and the target. New in FVBE.
 */
import { For, Match, Show, Switch } from 'solid-js';
import type { StrategyJson } from '../../api/types';
import { GROUP_TEXT, isCross, levelText, operandText, opText, parseStrategy, ruleText, type Operand, type RuleNode, type SideView } from '../../lib/rules';
import { SideTag } from './SideBadges';

export function RuleTree(props: { strategy: StrategyJson }) {
  const sides = () => parseStrategy(props.strategy);
  return (
    <div class="flex flex-col gap-3">
      <For each={sides()} fallback={<p class="text-text-1">This strategy has no long and no short rules.</p>}>
        {(side) => <SideBlock side={side} />}
      </For>
    </div>
  );
}

function SideBlock(props: { side: SideView }) {
  const s = () => props.side;
  return (
    <section class="rounded-md border border-border bg-bg-1" aria-label={`${s().side} rules`}>
      <header class="flex items-center gap-2 border-b border-border px-3 h-8">
        <SideTag side={s().side} long />
        <span class="text-xs text-text-1">{s().side === 'long' ? 'Buys, then sells to close' : 'Sells, then buys back to close'}</span>
      </header>
      <div class="flex flex-col gap-2.5 px-3 py-2.5">
        <Part title="Entry" hint="True at the close of a candle: the position opens at the next open.">
          <Node node={s().entry} />
        </Part>
        <Part title="Exit" hint="True at the close of a candle while the position is open: it closes at the next open.">
          <Show when={s().exit} fallback={<p class="text-xs text-text-1">No exit rule. Only the stop, the target or the end of the data close the position.</p>}>
            {(exit) => <Node node={exit()} />}
          </Show>
        </Part>
        <div class="grid grid-cols-2 gap-2">
          <Level title="Stop" text={s().stop ? levelText(s().stop!, s().side, 'stop') : undefined} />
          <Level title="Target" text={s().target ? levelText(s().target!, s().side, 'target') : undefined} />
        </div>
      </div>
    </section>
  );
}

function Part(props: { title: string; hint: string; children: import('solid-js').JSX.Element }) {
  return (
    <div class="flex flex-col gap-1">
      <span class="section-label" data-tip={props.hint}>
        {props.title}
      </span>
      {props.children}
    </div>
  );
}

function Level(props: { title: string; text?: string }) {
  return (
    <div class="flex flex-col gap-0.5 rounded-sm border border-border bg-glass-2 px-2 py-1.5 min-w-0">
      <span class="section-label">{props.title}</span>
      <span class={`text-xs ${props.text ? 'text-text-0' : 'text-text-1'}`}>{props.text ?? 'None'}</span>
    </div>
  );
}

function Node(props: { node: RuleNode }) {
  return (
    <Switch>
      <Match when={props.node.kind === 'all' || props.node.kind === 'any'}>
        {(() => {
          const n = props.node as Extract<RuleNode, { kind: 'all' | 'any' }>;
          return (
            <div class="flex flex-col gap-1" aria-label={ruleText(n)}>
              <span
                class={`self-start rounded-xs px-1.5 text-2xs font-bold uppercase leading-4 tracking-wide ${
                  n.kind === 'all' ? 'bg-bg-active text-accent-2' : 'bg-glass-1 text-text-0'
                }`}
              >
                {GROUP_TEXT[n.kind]}
              </span>
              <ul class="m-0 flex list-none flex-col gap-1 border-l border-glass-border pl-3 ml-1.5">
                <For each={n.children}>
                  {(child) => (
                    <li class="relative before:absolute before:-left-3 before:top-2.5 before:h-px before:w-2.5 before:bg-glass-border">
                      <Node node={child} />
                    </li>
                  )}
                </For>
              </ul>
            </div>
          );
        })()}
      </Match>
      <Match when={props.node.kind === 'is'}>
        {(() => {
          const n = props.node as Extract<RuleNode, { kind: 'is' }>;
          return (
            <div class="flex flex-wrap items-center gap-1 text-xs leading-5">
              <Chip operand={n.a} />
              <span class={`px-1 ${isCross(n.op) ? 'font-semibold text-warn-text' : 'text-text-1'}`} data-tip={isCross(n.op) ? 'An event: true only at the candle of the cross' : 'A state: true at every candle where it holds'}>
                {opText(n.op)}
              </span>
              <Chip operand={n.b} />
            </div>
          );
        })()}
      </Match>
      <Match when={props.node.kind === 'unknown'}>
        <code class="text-xs text-warn-text break-all">{JSON.stringify((props.node as { raw: unknown }).raw)}</code>
      </Match>
    </Switch>
  );
}

function Chip(props: { operand: Operand }) {
  const cls = () => {
    switch (props.operand.kind) {
      case 'indicator':
        return 'border-glass-border bg-glass-2 text-text-0';
      case 'price':
        return 'border-border bg-bg-2 text-info';
      case 'value':
        return 'border-transparent text-(--code-number) font-mono';
      default:
        return 'border-warn text-warn-text';
    }
  };
  return <span class={`inline-flex items-center rounded-xs border px-1.5 leading-5 tabular-nums ${cls()}`}>{operandText(props.operand)}</span>;
}
