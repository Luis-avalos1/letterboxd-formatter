/**
 * The command catalogue: one entry per thing a user can do to their text.
 *
 * The toolbar, the keyboard handler, and the options page all read from this
 * list, so adding a button is a one-line change here rather than three
 * coordinated edits that drift apart.
 */

import type { TagFamily } from './markup/scan';

export type CommandId = 'bold' | 'italic' | 'link' | 'quote';

export interface CommandSpec {
  readonly id: CommandId;
  readonly label: string;
  /** Shown in the tooltip alongside the resolved shortcut. */
  readonly description: string;
  /** Which markup family this toggles, for active-state highlighting. */
  readonly family: TagFamily;
  /**
   * Default binding in the normalised form the shortcut matcher understands:
   * modifiers in a fixed order, then the key. `Mod` means Cmd on macOS and
   * Ctrl everywhere else.
   */
  readonly defaultShortcut: string;
}

export const COMMANDS: readonly CommandSpec[] = [
  {
    id: 'bold',
    label: 'Bold',
    description: 'Bold the selected text',
    family: 'bold',
    defaultShortcut: 'Mod+B',
  },
  {
    id: 'italic',
    label: 'Italic',
    description: 'Italicise the selected text',
    family: 'italic',
    defaultShortcut: 'Mod+I',
  },
  {
    id: 'link',
    label: 'Link',
    description: 'Turn the selection into a link',
    family: 'link',
    defaultShortcut: 'Mod+K',
  },
  {
    id: 'quote',
    label: 'Quote',
    description: 'Wrap the selected lines in a blockquote',
    family: 'quote',
    defaultShortcut: 'Mod+Shift+.',
  },
];

const BY_ID = new Map<CommandId, CommandSpec>(COMMANDS.map((c) => [c.id, c]));

export function commandById(id: CommandId): CommandSpec | undefined {
  return BY_ID.get(id);
}

export const COMMAND_IDS: readonly CommandId[] = COMMANDS.map((c) => c.id);

export function isCommandId(value: unknown): value is CommandId {
  return typeof value === 'string' && BY_ID.has(value as CommandId);
}
