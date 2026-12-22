/**
 * Stack of the open modals. `Esc` must close only the top modal. Port of `components/modal_stack.rs`.
 *
 * Each modal pushes itself when it opens and removes itself when it closes. Each window-level
 * `Esc` listener asks `isTop` before it acts. A listener that closes its modal also calls
 * `preventDefault` on the event, so that a listener that runs later ignores the same key.
 */

/** The order of the open modals. The last one is the top. */
export class Stack {
  private next = 0;
  private open: number[] = [];

  /** Adds a modal on top and returns its number. */
  push(): number {
    this.next += 1;
    this.open.push(this.next);
    return this.next;
  }

  /** Removes a modal. It does nothing when the modal is not in the stack. */
  remove(id: number): void {
    this.open = this.open.filter((x) => x !== id);
  }

  /** Returns `true` when the modal is the top one. */
  isTop(id: number): boolean {
    return this.open.length > 0 && this.open[this.open.length - 1] === id;
  }

  /** Returns `true` when no modal is open. */
  isEmpty(): boolean {
    return this.open.length === 0;
  }
}

/** The stack of the page (Rust: a thread-local). */
const STACK = new Stack();

export const push = (): number => STACK.push();
export const remove = (id: number): void => STACK.remove(id);
export const isTop = (id: number): boolean => STACK.isTop(id);
export const isEmpty = (): boolean => STACK.isEmpty();
