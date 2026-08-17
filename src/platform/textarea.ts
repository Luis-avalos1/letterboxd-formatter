/**
 * The bridge between pure transforms and a real `<textarea>`.
 *
 * There is exactly one hard problem in this file: **not destroying the undo
 * stack**. The obvious implementation — build the new string, assign
 * `el.value` — wipes the browser's native undo history, so Ctrl+Z after
 * clicking Bold throws away everything the user typed. That single bug is the
 * most common complaint about extensions of this kind, and at least one shipping
 * Letterboxd formatter has it today.
 *
 * `document.execCommand('insertText')` is deprecated, unloved, and the only API
 * that still feeds the native undo stack. `setRangeText` is the standardised
 * replacement and does *not* reliably do so. We therefore use execCommand first
 * and treat `setRangeText` as the degraded fallback, with a capability probe
 * rather than a browser sniff so the day execCommand is finally removed we
 * simply fall back instead of breaking.
 */

import type { Edit, TextState, TransformResult } from '../core/markup/transform';

export type EditableField = HTMLTextAreaElement | HTMLInputElement;

export function readState(field: EditableField): TextState {
  return {
    text: field.value,
    selectionStart: field.selectionStart ?? field.value.length,
    selectionEnd: field.selectionEnd ?? field.value.length,
  };
}

/**
 * Applies a transform, preserving undo where the browser allows it.
 *
 * Edits arrive in ascending order but are applied descending, so that each
 * edit's indices are still valid when its turn comes.
 */
export function applyTransform(field: EditableField, result: TransformResult): void {
  if (result.edits.length === 0) return;

  const descending = [...result.edits].sort((a, b) => b.start - a.start);

  // The field must be focused for execCommand to target it.
  if (document.activeElement !== field) field.focus({ preventScroll: true });

  for (const edit of descending) {
    applyEdit(field, edit);
  }

  field.setSelectionRange(result.selectionStart, result.selectionEnd);
}

function applyEdit(field: EditableField, edit: Edit): void {
  field.setSelectionRange(edit.start, edit.end);

  if (tryExecCommand(edit)) return;

  // Degraded path: correct text, possibly a coarser undo entry.
  field.setRangeText(edit.insert, edit.start, edit.end, 'end');
  notifyInput(field, edit.insert);
}

function tryExecCommand(edit: Edit): boolean {
  try {
    if (edit.insert === '') {
      // insertText with an empty string is a no-op in some engines; deleting a
      // selection is a separate command.
      return edit.end > edit.start && document.execCommand('delete');
    }
    return document.execCommand('insertText', false, edit.insert);
  } catch {
    return false;
  }
}

/**
 * Tells the host page that the value changed.
 *
 * execCommand fires `input` itself; `setRangeText` does not. Letterboxd's own
 * code listens for it (dirty tracking, the character counter, enabling Save), so
 * skipping this would leave the page believing the review is unchanged and
 * quietly discard it.
 *
 * The value-tracker reset is for React-rendered surfaces: React dedupes events
 * against its own cached value, so without this a React island would ignore the
 * change entirely. Letterboxd's review composer is server-rendered today, but it
 * has React islands elsewhere and is migrating.
 */
function notifyInput(field: EditableField, data: string): void {
  resetReactValueTracker(field);
  field.dispatchEvent(
    new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data }),
  );
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

interface ReactTracked {
  _valueTracker?: { setValue(value: string): void };
}

function resetReactValueTracker(field: EditableField): void {
  const tracker = (field as unknown as ReactTracked)._valueTracker;
  if (tracker !== undefined) tracker.setValue('');
}

/**
 * Whether the browser still honours the undo-preserving path. Surfaced in the
 * options page diagnostics so a user reporting "undo is broken" gets an answer
 * instead of a shrug.
 */
export function supportsNativeUndoInsertion(): boolean {
  return typeof document.execCommand === 'function' && document.queryCommandSupported !== undefined
    ? safeQuery('insertText')
    : typeof document.execCommand === 'function';
}

function safeQuery(command: string): boolean {
  try {
    return document.queryCommandSupported(command);
  } catch {
    return false;
  }
}
