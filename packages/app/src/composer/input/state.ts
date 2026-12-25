import type { SendShortcut } from "@/hooks/use-settings";
import type { ActiveTurnBehavior } from "@getpaseo/protocol/messages";
import type { MessagePayload, TextReplacement } from "@/composer/types";

export type SendBehavior = ActiveTurnBehavior | "queue";

export function resolveActiveSendBehavior(
  sendBehavior: SendBehavior,
  hasPendingPermission: boolean,
  hostHasMessageQueue: boolean,
): SendBehavior {
  if (sendBehavior !== "queue") return sendBehavior;
  if (hasPendingPermission) return "interrupt";
  // COMPAT(agentMessageQueue): added in v0.18.2, remove gate after 2027-06-01.
  // Steering keeps the running turn alive on a host that cannot hold the message.
  return hostHasMessageQueue ? "queue" : "steer";
}

interface ComposerSurfaceState {
  opacity: 0 | 1;
  pointerEvents: "auto" | "none";
}

export interface ComposerSurfacePresentation {
  input: ComposerSurfaceState;
  overlay: ComposerSurfaceState;
}

const INPUT_PRESENTATION: ComposerSurfacePresentation = {
  input: { opacity: 1, pointerEvents: "auto" },
  overlay: { opacity: 0, pointerEvents: "none" },
};

const OVERLAY_PRESENTATION: ComposerSurfacePresentation = {
  input: { opacity: 0, pointerEvents: "none" },
  overlay: { opacity: 1, pointerEvents: "auto" },
};

export function resolveComposerSurfacePresentation(
  showOverlay: boolean,
): ComposerSurfacePresentation {
  return showOverlay ? OVERLAY_PRESENTATION : INPUT_PRESENTATION;
}

interface SendActionContext {
  defaultSendBehavior: SendBehavior;
  isAgentRunning: boolean;
  onQueue: ((payload: MessagePayload) => void) | undefined;
  handleSendMessage: () => void;
  handleQueueMessage: () => void;
}

/** What the composer's keyboard actions ask the message input to do. */
export type MessageInputKeyboardActionKind = "focus";

interface MessageInputKeyboardActions {
  focusInput: () => void;
}

export function runDefaultSendAction(ctx: SendActionContext): void {
  if (ctx.defaultSendBehavior === "queue" && ctx.isAgentRunning && ctx.onQueue) {
    ctx.handleQueueMessage();
    return;
  }
  ctx.handleSendMessage();
}

export type AlternateSendAction = "queue" | "send";

/**
 * What Mod+Enter and a long-press on Send do instead of the default send. Null while
 * no turn is running, where both fall back to the default send.
 */
export function resolveAlternateSendAction(
  ctx: Pick<SendActionContext, "defaultSendBehavior" | "isAgentRunning" | "onQueue">,
): AlternateSendAction | null {
  if (!ctx.isAgentRunning || !ctx.onQueue) return null;
  return ctx.defaultSendBehavior === "queue" ? "send" : "queue";
}

export function runAlternateSendAction(ctx: SendActionContext): void {
  const action = resolveAlternateSendAction(ctx);
  if (action === "queue") {
    ctx.handleQueueMessage();
    return;
  }
  if (action === "send") {
    ctx.handleSendMessage();
    return;
  }
  runDefaultSendAction(ctx);
}

export type MessageInputEnterAction = "alternate-send" | "default-send";

export interface MessageInputEnterContext {
  submitOnEnter: boolean;
  sendShortcut: SendShortcut;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  isAgentRunning: boolean;
  onQueue: ((payload: MessagePayload) => void) | undefined;
}

export function resolveMessageInputEnterAction(
  ctx: MessageInputEnterContext,
): MessageInputEnterAction | null {
  if (!ctx.submitOnEnter) return null;
  if (ctx.shiftKey) return null;
  const hasModifier = ctx.metaKey || ctx.ctrlKey;
  if (ctx.sendShortcut === "mod-enter") return hasModifier ? "default-send" : null;
  if (hasModifier && ctx.isAgentRunning && ctx.onQueue) return "alternate-send";
  return "default-send";
}

export function runMessageInputKeyboardAction(
  action: MessageInputKeyboardActionKind,
  actions: MessageInputKeyboardActions,
): boolean {
  if (action === "focus") {
    actions.focusInput();
    return true;
  }
  return false;
}

/**
 * Put the fullscreen glyph's visible right edge on the text rail, letting its
 * hit area extend into the padding. Both Lucide glyphs reach x21 of 24 and use
 * the default 2-unit stroke (one viewBox unit beyond the path).
 */
export function resolveGlyphRailOffset(input: {
  controlSize: number;
  glyphIconSize: number;
}): number {
  const inkInset = (input.controlSize - input.glyphIconSize) / 2 + (2 * input.glyphIconSize) / 24;
  return -inkInset;
}

// A new document already mounts its own native input. Hydrating the same empty
// text has no multiline sizing to discard. An explicit clear still resets history.
export function shouldResetPromptInput(
  liveText: string,
  replacement: TextReplacement,
  native: boolean,
): boolean {
  if (replacement.kind === "initial" || replacement.text !== "") return false;
  return replacement.kind === "replace" || !native || liveText !== "";
}

export function resolveComposerSurfaceText(
  liveText: string,
  replacement: TextReplacement,
  appliedReplacementKey: string,
): string {
  return replacement.key === appliedReplacementKey ? liveText : replacement.text;
}

/**
 * The prompt editor's reset key. A loaded draft starts a fresh undo history; a rewrite of the text
 * the user is editing stays one undo step in it.
 */
export function resolvePromptResetKey(currentKey: string, replacement: TextReplacement): string {
  return replacement.kind === "replace" ? currentKey : replacement.key;
}

/** A retained caret must fit the text the remounted editor shows. */
export function resolveRetainedSelection(
  retained: { start: number; end: number },
  textLength: number,
): { start: number; end: number } {
  const end = Math.min(Math.max(retained.end, 0), textLength);
  const start = Math.min(Math.max(retained.start, 0), end);
  return { start, end };
}

/**
 * Whether plain Enter (or Mod+Enter) submits from the composer. Requires a runtime
 * with configurable desktop send keys plus a hardware keyboard or Electron host,
 * regardless of window width.
 */
export function resolveShouldSubmitOnEnter(input: {
  supportsConfigurableComposerSendKeys: boolean;
  hasHardwareKeyboard: boolean;
  isElectron: boolean;
}): boolean {
  return (
    input.supportsConfigurableComposerSendKeys && (input.hasHardwareKeyboard || input.isElectron)
  );
}

/**
 * On non-web desktop runtimes (GPUI), setting `submitBehavior="submit"` sends on plain Return
 * while Shift+Return inserts a newline. Web handles Return in `onKeyPress` instead.
 */
export function resolveComposerSubmitBehavior(
  shouldSubmitOnEnter: boolean,
  sendShortcut: SendShortcut,
  isWebRuntime: boolean,
): "submit" | undefined {
  if (!shouldSubmitOnEnter || sendShortcut !== "enter" || isWebRuntime) return undefined;
  return "submit";
}
