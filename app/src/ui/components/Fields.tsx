/**
 * Form inputs of the design system. Port of `components/fields.rs`.
 *
 * Leptos bound each input to an `RwSignal`; here each input is controlled: `value` (or
 * `checked`) plus an `onChange` callback that receives the new value.
 */
import { createEffect, createSignal, For, Show, type JSX } from 'solid-js';
import { nextId } from '../lib/ids';
import { checkError, type NumberRule } from '../lib/numeric';

/** The control inside a `Field`: the first element that takes input. */
const CONTROL = 'input:not([type=hidden]), select, textarea, [role=combobox]';

export interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  /** Show a marker for a required field. */
  required?: boolean;
  /** Hide the label on screen. A screen reader still reads it. */
  hideLabel?: boolean;
  /**
   * The content is a group of buttons, for example `Segmented`. The field then draws a group with
   * a name, not a `label`, because a click on a label would press the first button.
   */
  group?: boolean;
  class?: string;
  children?: JSX.Element;
}

/**
 * A label with an input, an optional hint and an optional error. The field links its parts for a
 * screen reader: the input gets its name from the label, the hint and the error are its
 * description, and an error sets `aria-invalid` on the input.
 */
export function Field(props: FieldProps) {
  const id = nextId('field');
  const [labelId, hintId, errorId] = [`${id}-label`, `${id}-hint`, `${id}-error`];
  let root: HTMLLabelElement | undefined;
  createEffect(() => {
    const hint = props.hint ?? '';
    const error = props.error;
    const control = root?.querySelector(CONTROL);
    if (!control) return;
    if (props.label) control.setAttribute('aria-labelledby', labelId);
    const described: string[] = [];
    if (hint) described.push(hintId);
    if (error !== undefined) described.push(errorId);
    if (described.length === 0) control.removeAttribute('aria-describedby');
    else control.setAttribute('aria-describedby', described.join(' '));
    if (error !== undefined) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
    if (props.required) control.setAttribute('aria-required', 'true');
  });
  const cls = () => `flex flex-col gap-1 min-w-0 ${props.class ?? ''}`;
  const content = () => (
    <>
      <Show when={props.label}>
        <span id={labelId} class={props.hideLabel ? 'sr-only' : 'text-xs text-text-1 flex items-center gap-1'}>
          {props.label}
          <Show when={props.required}>
            <span class="text-accent-2" aria-hidden="true" data-tip="Required">
              *
            </span>
          </Show>
        </span>
      </Show>
      {props.children}
      <Show when={props.hint}>
        <span id={hintId} class="text-2xs text-text-1">
          {props.hint}
        </span>
      </Show>
      <span id={errorId} class="text-xs text-danger-text empty:hidden" aria-live="polite">
        {props.error}
      </span>
    </>
  );
  return (
    <Show
      when={props.group}
      fallback={
        <label ref={root} class={cls()}>
          {content()}
        </label>
      }
    >
      <div class={cls()} role="group" aria-labelledby={props.label ? labelId : undefined}>
        {content()}
      </div>
    </Show>
  );
}

export interface TextInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** HTML input type, for example `text` or `date`. Default `text`. */
  kind?: string;
  class?: string;
  min?: string;
  max?: string;
  mono?: boolean;
  /** Name for a screen reader, for an input that has no `Field` label. */
  ariaLabel?: string;
}

/** Single-line text input. */
export function TextInput(props: TextInputProps) {
  return (
    <input
      class={`field-input ${props.mono ? 'font-mono' : ''} ${props.class ?? ''}`}
      type={props.kind ?? 'text'}
      placeholder={props.placeholder ?? ''}
      aria-label={props.ariaLabel || undefined}
      min={props.min ?? ''}
      max={props.max ?? ''}
      spellcheck={false}
      autocomplete="off"
      value={props.value}
      disabled={!!props.disabled}
      onInput={(ev) => props.onChange(ev.currentTarget.value)}
    />
  );
}

export interface NumberFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rule: NumberRule;
  hint?: string;
  required?: boolean;
  disabled?: boolean;
  class?: string;
}

/**
 * A `Field` with a number input. It checks the text while the user types. The error shows after
 * the user leaves the input once; then it follows each change.
 */
export function NumberField(props: NumberFieldProps) {
  const [touched, setTouched] = createSignal(false);
  const error = () => (touched() ? checkError(props.value, props.rule) : undefined);
  return (
    <Field label={props.label} hint={props.hint} error={error()} required={props.required} class={props.class}>
      <input
        class="field-input font-mono"
        type="text"
        inputmode={props.rule.integer ? 'numeric' : 'decimal'}
        spellcheck={false}
        autocomplete="off"
        value={props.value}
        disabled={!!props.disabled}
        onInput={(ev) => props.onChange(ev.currentTarget.value)}
        onBlur={() => setTouched(true)}
      />
    </Field>
  );
}

export interface TextAreaProps {
  value: string;
  onChange: (value: string) => void;
  /** Default 3. */
  rows?: number;
  placeholder?: string;
  /** Name for a screen reader, for an area that has no `Field` label. */
  ariaLabel?: string;
}

/** Multi-line text area. */
export function TextArea(props: TextAreaProps) {
  return (
    <textarea
      class="field-input font-mono"
      rows={props.rows ?? 3}
      placeholder={props.placeholder ?? ''}
      aria-label={props.ariaLabel || undefined}
      spellcheck={false}
      value={props.value}
      onInput={(ev) => props.onChange(ev.currentTarget.value)}
    />
  );
}

/** Check box with a label. */
export function Checkbox(props: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label class="inline-flex items-center gap-2 h-(--control-h) select-none cursor-pointer has-disabled:cursor-not-allowed has-disabled:opacity-50">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={!!props.disabled}
        onChange={(ev) => props.onChange(ev.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

export interface SegmentedProps {
  value: string;
  onChange: (value: string) => void;
  /** `[value, label]` pairs. */
  options: readonly (readonly [string, string])[];
  /** Names the group for a screen reader. Do not set it when a `Field` with `group` names it. */
  label?: string;
}

/** Group of buttons where one is active. Each button has `aria-pressed`. */
export function Segmented(props: SegmentedProps) {
  return (
    <div
      class="inline-flex h-(--control-h) rounded-sm border border-border overflow-hidden"
      role="group"
      aria-label={props.label || undefined}
    >
      <For each={props.options}>
        {([key, label]) => (
          <button
            type="button"
            class={
              props.value === key
                ? 'px-2.5 text-sm bg-bg-active text-accent-2 font-medium focus-visible:outline-offset-[-2px]'
                : 'px-2.5 text-sm text-text-1 hover:bg-bg-hover hover:text-text-0 focus-visible:outline-offset-[-2px]'
            }
            aria-pressed={String(props.value === key) as 'true' | 'false'}
            onClick={() => props.onChange(key)}
          >
            {label}
          </button>
        )}
      </For>
    </div>
  );
}
