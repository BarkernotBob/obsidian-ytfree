/**
 * Marks a button as destructive: `setDestructive` on Obsidian 1.13+, which
 * deprecated `setWarning`, and `setWarning` on the older versions we support.
 * The check is requireApiVersion, not `typeof button.setDestructive`: the
 * community store's scan accepts only the former as a guard.
 */

import { requireApiVersion, type ButtonComponent } from "obsidian";

export function markDestructive(button: ButtonComponent): ButtonComponent {
  if (requireApiVersion("1.13.0")) button.setDestructive();
  else button.setWarning();
  return button;
}
