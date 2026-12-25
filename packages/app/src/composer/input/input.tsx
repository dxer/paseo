import {
  supportsConfigurableComposerSendKeys,
  useHardwareKeyboardPresent,
  useKeyboardFocusSurface,
  useShortcutKeys,
} from "@/keyboard";
import type { SendShortcut } from "@/hooks/use-settings";
import { useKeyedState } from "@/hooks/use-keyed-state";
import { useStableEvent } from "@/hooks/use-stable-event";
import {
  useComposerEditingSession,
  useComposerFullscreen,
  type ComposerEditingSession,
} from "@/composer/editing-session";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { View, Platform, Text, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useMemo,
  forwardRef,
} from "react";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { Theme } from "@/styles/theme";
import {
  controlSizingForLayout,
  TOOLBAR_CONTROL_GAP,
  TOOLBAR_CONTROL_HEIGHT,
  TOOLBAR_DISC_SIZE,
  toolbarGlyphsFor,
  toolbarGlyphTone,
  type ToolbarGlyph,
  toolbarSlot,
} from "@/components/ui/control-geometry";
import { bySizing } from "@/components/ui/control-sizing";
import {
  COMPOSER_BORDER_WIDTH,
  COMPOSER_PADDING_BOTTOM,
  COMPOSER_PADDING_HORIZONTAL,
  COMPOSER_CORNER_RADIUS,
  COMPOSER_PADDING_TOP,
  COMPOSER_ROW_GAP,
  composerToolbarOverhang,
  resolveComposerLeadingEdge,
} from "@/composer/input/toolbar-rails";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import CornerDownLeft from "lucide-react-native/icons/corner-down-left";
import Plus from "lucide-react-native/icons/plus";
import * as Haptics from "expo-haptics";
import { hasFinePointer } from "@/hooks/pointer-capabilities";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useToast } from "@/contexts/toast-context";
import { collectImageFiles, filesToImageAttachments } from "@/utils/image-attachments-from-files";
import { isRasterImageFile } from "@/attachments/file-types";
import type { ComposerAttachment } from "@/attachments/types";
import type { ImageAttachment, MessagePayload, TextReplacement } from "@/composer/types";
import { focusWithRetries } from "@/utils/web-focus";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Shortcut } from "@/components/ui/shortcut";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIosHardwareKeyboardSubmit } from "@/hooks/use-ios-hardware-keyboard-submit";
import { formatShortcut, type ShortcutKey } from "@/utils/format-shortcut";
import { getShortcutOs } from "@/utils/shortcut-platform";
import { getIsElectron, isNative, isWeb } from "@/constants/platform";
import { composerMinInputHeight } from "@/constants/presentation";
import { supportsTouchHaptics } from "@/constants/touch-timing";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useComposerKeyboardScope } from "@/composer/keyboard-scope";
import { RenderProfile } from "@/utils/render-profiler";
import { ComposerInputPresentation } from "./presentation";
import { resolveComposerInputMode, type ComposerInputMode } from "@/composer/input-mode";
import { convertLinkedPasteToMarkdown } from "@/composer/pasted-text";
import type { NativePastedFile } from "@/composer/native-pasted-image";
import {
  PromptEditor,
  type PromptEditorAppearance,
  type PromptEditorHandle,
  type PromptKeyEvent,
  type PromptLanguage,
  type PromptPaste,
  type PromptReplaceOptions,
  type PromptSelection,
} from "@/rich-text";
import { composerLineHeight } from "@/composer/line-height";
import {
  resolveSendTooltipLabel,
  resolveSubmitAccessibilityHint,
  resolveSubmitAccessibilityLabel,
} from "./labels";
import {
  resolveAlternateSendAction,
  resolveComposerSubmitBehavior,
  resolveComposerSurfaceText,
  resolvePromptResetKey,
  shouldResetPromptInput,
  resolveMessageInputEnterAction,
  resolveRetainedSelection,
  resolveShouldSubmitOnEnter,
  runAlternateSendAction,
  runDefaultSendAction,
  runMessageInputKeyboardAction,
  type MessageInputKeyboardActionKind,
} from "./state";

const DEFAULT_SEND_KEYS: ShortcutKey[][] = [["Enter"]];
const MOD_ENTER_SEND_KEYS: ShortcutKey[][] = [["mod", "Enter"]];

function resolveSendKeys(sendShortcut: SendShortcut): ShortcutKey[][] {
  return sendShortcut === "mod-enter" ? MOD_ENTER_SEND_KEYS : DEFAULT_SEND_KEYS;
}

export interface AttachmentMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  icon?: React.ReactElement | null;
}

export interface ComposerInputSnapshot {
  text: string;
  selection: { start: number; end: number };
}

export interface ComposerKeyPressEvent {
  key: string;
  /** Shift, Alt, Ctrl, or Meta was held. */
  hasModifier: boolean;
  preventDefault: () => void;
  input: ComposerInputSnapshot;
}

export interface MessageInputProps {
  editingSession?: ComposerEditingSession;
  submissionError?: React.ReactNode;
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: (payload: MessagePayload) => void;
  /** When true, the submit button is enabled even without text or images (e.g. external attachment selected). */
  hasExternalContent?: boolean;
  /** When true, the submit button stays visible and can submit even with no content. */
  allowEmptySubmit?: boolean;
  /** Optional accessibility label for the primary submit button. */
  submitButtonAccessibilityLabel?: string;
  /** Optional testID for the primary submit button. */
  submitButtonTestID?: string;
  submitIcon?: "arrow" | "return";
  isSubmitDisabled?: boolean;
  isSubmitLoading?: boolean;
  /** When true, the host keeps the text after submit instead of clearing it. */
  preserveTextOnSubmit?: boolean;
  attachments: ComposerAttachment[];
  cwd: string;
  attachmentMenuItems: AttachmentMenuItem[];
  onAttachButtonRef?: (node: View | null) => void;
  onAddImages?: (images: ImageAttachment[]) => void;
  onPasteFiles?: (files: File[]) => void;
  onPasteImages?: (files: readonly NativePastedFile[]) => void;
  client: DaemonClient | null;
  placeholder?: string;
  autoFocus?: boolean;
  autoFocusKey?: string;
  disabled?: boolean;
  /** Content to render on the left side of the composer toolbar (e.g., AgentControls) */
  leftContent?: React.ReactNode;
  /** Content to render on the right side before the trailing disc (e.g., context window meter) */
  beforeTrailingContent?: React.ReactNode;
  /** Primary action to render when the agent is active and the composer has no sendable content. */
  activeActionContent?: React.ReactNode;
  /** When true and there's sendable content, calls onQueue instead of onSubmit */
  isAgentRunning?: boolean;
  /** Controls what the default send action (Enter, send button) does when the agent is
   *  running. "interrupt" and "steer" send immediately, "queue" queues. Required so the default
   *  lives only in DEFAULT_CLIENT_SETTINGS. */
  defaultSendBehavior: "interrupt" | "steer" | "queue";
  sendShortcut: SendShortcut;
  /** Callback for queue button when agent is running */
  onQueue?: (payload: MessagePayload) => void;
  /** Optional handler used when submit button is in loading state. */
  onSubmitLoadingPress?: () => void;
  /** Intercept key press events before default handling. Return true to prevent default. */
  onKeyPress?: (event: ComposerKeyPressEvent) => boolean;
  /** Reports selection updates from user input and programmatic replacements. */
  onSelectionChange?: (selection: { start: number; end: number }) => void;
  onFocusChange?: (focused: boolean) => void;
  onHeightChange?: (height: number) => void;
  /** Extra styles merged onto the input wrapper (e.g. elevated background). */
  inputWrapperStyle?: import("react-native").ViewStyle;
  /** Content rendered inside the bordered input surface, above the text input (e.g. attachment pills). */
  attachmentSlot?: React.ReactNode;
  /** What this composer is for. See `@/composer/input-mode` for what each mode implies. */
  inputMode?: ComposerInputMode;
  /** Renders `value` as static text on the same surface, for content there is nothing to type into. */
  readOnly?: boolean;
  /** Command issued when application state must replace native-owned text. */
  textReplacement: TextReplacement;
  /** Replaces the submit icon with this label, still inside the composer's own toolbar row. */
  submitLabel?: string;
  /** What shows as file, command and skill pills. Omit to show the prompt as plain text. */
  prompt?: PromptLanguage;
}

export interface MessageInputRef {
  focus: () => void;
  blur: () => void;
  isFocused: () => boolean;
  getText: () => string;
  getInputSnapshot: () => ComposerInputSnapshot;
  replaceText: (text: string, selection?: PromptSelection, options?: PromptReplaceOptions) => void;
  /** Clamped to the text the input holds. */
  setSelection: (selection: PromptSelection) => void;
  runKeyboardAction: (action: MessageInputKeyboardActionKind) => boolean;
}

const DEFAULT_MAX_INPUT_HEIGHT = 160;
const MAX_INPUT_VIEWPORT_RATIO = 0.5;
const MIN_INPUT_HEIGHT = composerMinInputHeight;
function glyphColorMapping(glyph: ToolbarGlyph, hovered: boolean) {
  return toolbarGlyphTone(glyph, hovered) === "foreground"
    ? iconForegroundMapping
    : iconForegroundMutedMapping;
}

function AttachButtonIcon({
  hovered,
  onAttachButtonRef,
  glyph,
}: {
  hovered: boolean;
  onAttachButtonRef: ((node: View | null) => void) | undefined;
  glyph: ToolbarGlyph;
}) {
  return (
    <View ref={onAttachButtonRef} collapsable={false} style={styles.attachButtonAnchor}>
      <ThemedPlus
        size={glyph.size}
        strokeWidth={glyph.strokeWidth}
        uniProps={glyphColorMapping(glyph, hovered)}
      />
    </View>
  );
}

function AttachmentMenuList({ items }: { items: AttachmentMenuItem[] }) {
  return (
    <>
      {items.map((item) => (
        <DropdownMenuItem
          key={item.id}
          testID={`message-input-attachment-menu-item-${item.id}`}
          disabled={item.disabled}
          onSelect={item.onSelect}
          leading={item.icon ?? null}
        >
          {item.label}
        </DropdownMenuItem>
      ))}
    </>
  );
}

function AttachmentDropdown({
  visible,
  isConnected,
  disabled,
  attachButtonStyle,
  renderAttachButtonIcon,
  attachmentMenuItems,
  addAttachmentLabel,
}: {
  visible: boolean;
  isConnected: boolean;
  disabled: boolean;
  attachButtonStyle: React.ComponentProps<typeof DropdownMenuTrigger>["style"];
  renderAttachButtonIcon: (input: { hovered?: boolean }) => React.ReactElement;
  attachmentMenuItems: AttachmentMenuItem[];
  addAttachmentLabel: string;
}) {
  const isButtonDisabled = !isConnected || disabled;
  if (!visible) return null;
  return (
    <DropdownMenu compactMode="sheet">
      <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            disabled={isButtonDisabled}
            accessibilityLabel={addAttachmentLabel}
            accessibilityRole="button"
            testID="message-input-attach-button"
            style={attachButtonStyle}
          >
            {renderAttachButtonIcon}
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" align="center" offset={8}>
          <Text style={styles.tooltipText}>{addAttachmentLabel}</Text>
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="start"
        offset={8}
        minWidth={220}
        testID="message-input-attachment-menu"
        sheetTitle={addAttachmentLabel}
      >
        <AttachmentMenuList items={attachmentMenuItems} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type ShortcutChord = NonNullable<React.ComponentProps<typeof Shortcut>["chord"]>;

function SendTooltipBody({
  label,
  sendKeys,
}: {
  label: string;
  sendKeys: ShortcutChord | null | undefined;
}) {
  return (
    <View style={styles.tooltipRow}>
      <Text style={styles.tooltipText}>{label}</Text>
      {sendKeys ? <Shortcut chord={sendKeys} /> : null}
    </View>
  );
}

function SendButtonContent({
  isSubmitLoading,
  submitIcon,
  submitLabel,
  glyph,
}: {
  isSubmitLoading: boolean;
  submitIcon: "arrow" | "return";
  submitLabel: string | undefined;
  glyph: ToolbarGlyph;
}) {
  if (isSubmitLoading) {
    return <ThemedLoadingSpinner size="small" uniProps={iconAccentForegroundMapping} />;
  }
  if (submitLabel) {
    return <Text style={styles.sendButtonLabel}>{submitLabel}</Text>;
  }
  if (submitIcon === "return") {
    return (
      <ThemedCornerDownLeft
        size={glyph.size}
        strokeWidth={glyph.strokeWidth}
        uniProps={iconAccentForegroundMapping}
      />
    );
  }
  return (
    <ThemedArrowUp
      size={glyph.size}
      strokeWidth={glyph.strokeWidth}
      uniProps={iconAccentForegroundMapping}
    />
  );
}

interface DesktopKeyPressContext {
  onKeyPressCallback: ((event: ComposerKeyPressEvent) => boolean) | undefined;
  submitOnEnter: boolean;
  sendShortcut: SendShortcut;
  isAgentRunning: boolean;
  onQueue: ((payload: MessagePayload) => void) | undefined;
  isSubmitDisabled: boolean;
  isSubmitLoading: boolean;
  disabled: boolean;
  handleAlternateSendAction: () => void;
  handleDefaultSendAction: () => void;
}

function handleDesktopKeyPressImpl(event: PromptKeyEvent, ctx: DesktopKeyPressContext): void {
  const { shiftKey, metaKey, ctrlKey, altKey } = event;

  if (ctx.onKeyPressCallback) {
    const handled = ctx.onKeyPressCallback({
      key: event.key,
      hasModifier: shiftKey || metaKey || ctrlKey || altKey,
      preventDefault: () => event.preventDefault(),
      input: event.snapshot,
    });
    if (handled) return;
  }

  if (event.key !== "Enter") return;

  const action = resolveMessageInputEnterAction({
    submitOnEnter: ctx.submitOnEnter,
    sendShortcut: ctx.sendShortcut,
    shiftKey,
    metaKey,
    ctrlKey,
    isAgentRunning: ctx.isAgentRunning,
    onQueue: ctx.onQueue,
  });
  if (action === null) return;

  if (ctx.isSubmitDisabled || ctx.isSubmitLoading || ctx.disabled) return;
  event.preventDefault();
  if (action === "alternate-send") {
    ctx.handleAlternateSendAction();
    return;
  }
  ctx.handleDefaultSendAction();
}

interface ComposerPasteArgs {
  isConnected: boolean;
  isSubmitLoading: boolean;
  disabled: boolean;
  onAddImages: ((images: ImageAttachment[]) => void) | undefined;
  onPasteFiles: ((files: File[]) => void) | undefined;
  onPasteImages: ((files: readonly NativePastedFile[]) => void) | undefined;
}

function splitPastedFiles(files: PromptPaste["files"]): {
  blobs: File[];
  localFiles: NativePastedFile[];
} {
  const blobs: File[] = [];
  const localFiles: NativePastedFile[] = [];
  for (const pasted of files) {
    if (pasted.kind === "blob") blobs.push(pasted.file);
    else localFiles.push(pasted);
  }
  return { blobs, localFiles };
}

/**
 * Turns pasted images and files into attachments and linked HTML into Markdown. Returns the text
 * the editor inserts, or null when the paste became attachments.
 */
function useComposerPaste(args: ComposerPasteArgs): (paste: PromptPaste) => string | null {
  const { isConnected, isSubmitLoading, disabled, onAddImages, onPasteFiles, onPasteImages } = args;
  // Images are read asynchronously. A change to the composer's state or draft owner while they are
  // read, or unmounting, starts a new generation and drops the pending result.
  const pasteGenerationRef = useRef(0);
  useEffect(
    () => () => {
      pasteGenerationRef.current += 1;
    },
    [disabled, isConnected, onAddImages],
  );

  return useCallback(
    (paste: PromptPaste): string | null => {
      const { blobs, localFiles } = splitPastedFiles(paste.files);
      // The platform reads local files itself, so they arrive whatever the composer's state.
      if (localFiles.length > 0) onPasteImages?.(localFiles);

      if (disabled) return paste.text;

      const imageFiles = collectImageFiles(blobs);
      const otherFiles = blobs.filter((file) => !isRasterImageFile(file));
      const canPasteFiles =
        isConnected && !isSubmitLoading && onPasteFiles !== undefined && !getIsElectron();
      const didPasteFiles = canPasteFiles && otherFiles.length > 0;
      if (didPasteFiles) onPasteFiles(otherFiles);

      if (imageFiles.length === 0) {
        if (didPasteFiles) return null;
        return convertLinkedPasteToMarkdown(paste.html, paste.text) ?? paste.text;
      }
      if (!isConnected || !onAddImages) return didPasteFiles ? null : paste.text;

      const generation = pasteGenerationRef.current;
      void filesToImageAttachments(imageFiles)
        .then((pastedAttachments) => {
          if (generation !== pasteGenerationRef.current || pastedAttachments.length === 0) return;
          onAddImages(pastedAttachments);
          return;
        })
        .catch((error) => {
          console.error("[MessageInput] Failed to process pasted images:", error);
        });
      // Content copied with both text and an image keeps both. Other files handed to the
      // composer consume the paste, so their text stays out of the draft.
      return didPasteFiles ? null : paste.text || null;
    },
    [disabled, isConnected, isSubmitLoading, onAddImages, onPasteFiles, onPasteImages],
  );
}

function useAutoFocusOnWebEffect(
  textInputRef: React.MutableRefObject<PromptEditorHandle | null>,
  autoFocus: boolean,
  autoFocusKey: string | undefined,
): void {
  useEffect(() => {
    if (!isWeb || !autoFocus) return;
    return focusWithRetries({
      focus: () => textInputRef.current?.focus(),
      isFocused: () => textInputRef.current?.isFocused() ?? false,
      deferInitialAttempt: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, autoFocusKey]);
}

function MessageInputAutoFocus({
  enabled,
  autoFocusKey,
  textInputRef,
}: {
  enabled: boolean;
  autoFocusKey: string | undefined;
  textInputRef: React.MutableRefObject<PromptEditorHandle | null>;
}) {
  const { isPaneFocused } = useComposerKeyboardScope();
  useAutoFocusOnWebEffect(textInputRef, enabled && isPaneFocused, autoFocusKey);
  return null;
}

const uiPromptAppearance = (theme: Theme): { appearance: PromptEditorAppearance } => ({
  appearance: promptAppearance(theme, theme.fontFamily.ui),
});
const monoPromptAppearance = (theme: Theme): { appearance: PromptEditorAppearance } => ({
  appearance: promptAppearance(theme, theme.fontFamily.mono),
});

function promptAppearance(theme: Theme, fontFamily: string): PromptEditorAppearance {
  return {
    fontFamily,
    fontSize: theme.fontSize.content,
    lineHeight: composerLineHeight(theme),
    textColor: theme.colors.foreground,
    placeholderColor: theme.colors.foregroundExtraMuted,
    caretColor: theme.colors.foreground,
    selectionColor: theme.colors.terminal.selectionBackground,
  };
}

const ThemedPromptEditor = withUnistyles(PromptEditor);

// The band the fullscreen glyph sits in is the editor's own trailing inset, so a tap anywhere in
// it (under the glyph, or where the glyph would be) is a tap on the editor: it focuses, shows the
// keyboard, and places the caret. Reserved whether or not the glyph shows, so text never reflows
// when it appears.
const FULLSCREEN_GLYPH_INSET = 36;

interface ComposerTextSurfaceProps {
  /** Changing it reloads `value` into the editor with a fresh undo history. */
  resetKey: string;
  /** Changing it shows `value` as another draft's document. */
  documentKey: string;
  readOnly: boolean;
  value: string;
  editorRef: React.Ref<PromptEditorHandle>;
  monospace: boolean;
  minHeight: number;
  maxHeight: number;
  readOnlyTextStyle: React.ComponentProps<typeof Text>["style"];
  placeholder: string;
  accessibilityLabel: string;
  onChangeText: (text: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  editable: boolean;
  reserveEnter: boolean;
  onKeyPress: ((event: PromptKeyEvent) => void) | undefined;
  onSelectionChange: (selection: PromptSelection) => void;
  onPaste: (paste: PromptPaste) => string | null;
  onPasteError: (message: string) => void;
  fullscreen: boolean;
  compact: boolean;
  onRenderedLinesChange: (lines: number) => void;
  focusHintVisible: boolean;
  focusInputKeys: ShortcutChord | null | undefined;
  focusHintLabel: string;
  prompt: PromptLanguage | undefined;
}

/**
 * The composer's content: an editable input, or static text when there is
 * nothing to type. Both sit in the same bordered surface, so read-only is a
 * state of this composer rather than a second one.
 */
function ComposerTextSurface(props: ComposerTextSurfaceProps): React.ReactElement {
  const { isActiveComposer } = useComposerKeyboardScope();
  const { focusHintLabel, focusHintVisible, focusInputKeys } = props;
  const [focusHintLayout, setFocusHintLayout] = useState<{ label: string; width: number }>();
  const handleFocusHintLayout = useCallback(
    (event: LayoutChangeEvent) => {
      setFocusHintLayout({ label: focusHintLabel, width: event.nativeEvent.layout.width });
    },
    [focusHintLabel],
  );
  const shouldShowFocusHint =
    isActiveComposer &&
    focusHintVisible &&
    Boolean(focusInputKeys) &&
    focusHintLabel.trim().length > 0;
  const focusHintWidth =
    shouldShowFocusHint && focusHintLayout?.label === focusHintLabel
      ? focusHintLayout.width
      : undefined;
  // Make room for the hint in the same render that reveals it.
  const trailingInset =
    focusHintWidth ?? (props.compact && !props.fullscreen ? FULLSCREEN_GLYPH_INSET : 0);
  if (props.readOnly) {
    return (
      <View style={styles.textInputScrollWrapper}>
        <Text style={props.readOnlyTextStyle} testID="composer-readonly-content">
          {props.value}
        </Text>
      </View>
    );
  }
  return (
    <View style={[styles.textInputScrollWrapper, props.fullscreen && styles.fullscreenTextSurface]}>
      <ThemedPromptEditor
        ref={props.editorRef}
        uniProps={props.monospace ? monoPromptAppearance : uiPromptAppearance}
        initialText={props.value}
        resetKey={props.resetKey}
        documentKey={props.documentKey}
        placeholder={props.placeholder}
        accessibilityLabel={props.accessibilityLabel}
        editable={props.editable}
        autoFocus={false}
        minHeight={props.minHeight}
        maxHeight={props.maxHeight}
        fullscreen={props.fullscreen}
        trailingInset={trailingInset}
        reserveEnter={props.reserveEnter}
        onChangeText={props.onChangeText}
        onSelectionChange={props.onSelectionChange}
        onKeyPress={props.onKeyPress}
        onPaste={props.onPaste}
        onPasteError={props.onPasteError}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
        onRenderedLinesChange={props.compact ? props.onRenderedLinesChange : undefined}
        prompt={props.prompt}
      />
      {shouldShowFocusHint ? (
        <Text
          key={focusHintLabel}
          style={[styles.focusHintText, focusHintWidth === undefined && styles.unmeasuredFocusHint]}
          pointerEvents="none"
          onLayout={handleFocusHintLayout}
        >
          {focusHintLabel}
        </Text>
      ) : null}
    </View>
  );
}

function SendButtonTooltip({
  shouldShow,
  canPressLoadingButton,
  onSubmitLoadingPress,
  onDefaultSendAction,
  onLongPressSend,
  isSendButtonDisabled,
  submitAccessibilityLabel,
  submitAccessibilityHint,
  sendButtonCombinedStyle,
  isSubmitLoading,
  submitIcon,
  submitLabel,
  submitButtonTestID,
  glyph,
  sendKeys,
  sendTooltipLabel,
}: {
  shouldShow: boolean;
  canPressLoadingButton: boolean;
  onSubmitLoadingPress: (() => void) | undefined;
  onDefaultSendAction: () => void;
  onLongPressSend: () => void;
  isSendButtonDisabled: boolean;
  submitAccessibilityLabel: string;
  submitAccessibilityHint: string | undefined;
  sendButtonCombinedStyle: React.ComponentProps<typeof TooltipTrigger>["style"];
  isSubmitLoading: boolean;
  submitIcon: "arrow" | "return";
  submitLabel: string | undefined;
  submitButtonTestID: string | undefined;
  glyph: ToolbarGlyph;
  sendKeys: ShortcutChord | null | undefined;
  sendTooltipLabel: string;
}) {
  if (!shouldShow) return null;
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={canPressLoadingButton ? onSubmitLoadingPress : onDefaultSendAction}
        onLongPress={canPressLoadingButton ? undefined : onLongPressSend}
        disabled={isSendButtonDisabled}
        accessibilityLabel={submitAccessibilityLabel}
        accessibilityHint={submitAccessibilityHint}
        accessibilityRole="button"
        testID={submitButtonTestID}
        style={sendButtonCombinedStyle}
      >
        <View style={submitLabel ? styles.sendButtonDiscLabeled : styles.sendButtonDisc}>
          <SendButtonContent
            isSubmitLoading={isSubmitLoading}
            submitIcon={submitIcon}
            submitLabel={submitLabel}
            glyph={glyph}
          />
        </View>
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8}>
        <SendTooltipBody label={sendTooltipLabel} sendKeys={sendKeys} />
      </TooltipContent>
    </Tooltip>
  );
}

type PrimaryActionKind = "send" | "active" | "none";

function hasSendableComposerContent(input: {
  hasText: boolean;
  attachments: readonly ComposerAttachment[];
  hasExternalContent: boolean;
}): boolean {
  return input.hasText || input.attachments.length > 0 || input.hasExternalContent;
}

function resolvePrimaryActionKind(input: {
  hasSendableContent: boolean;
  allowEmptySubmit: boolean;
  isAgentRunning: boolean;
  isSubmitLoading: boolean;
}): PrimaryActionKind {
  if (input.hasSendableContent || input.allowEmptySubmit) return "send";
  if (input.isAgentRunning) return "active";
  if (input.isSubmitLoading) return "send";
  return "none";
}

function PrimaryAction({
  kind,
  activeActionContent,
  ...sendButtonProps
}: {
  kind: PrimaryActionKind;
  activeActionContent: React.ReactNode;
} & React.ComponentProps<typeof SendButtonTooltip>) {
  if (kind === "active") return activeActionContent;
  if (kind === "send") return <SendButtonTooltip {...sendButtonProps} />;
  return null;
}
interface SendMessageContext {
  value: string;
  attachments: ComposerAttachment[];
  hasExternalContent: boolean;
  allowEmptySubmit: boolean;
  cwd: string;
  isAgentRunning: boolean;
  onSubmit: (payload: MessagePayload) => void;
  exitFullscreen: () => void;
}

function sendMessageImpl(ctx: SendMessageContext): void {
  const trimmed = ctx.value.trim();
  if (
    !trimmed &&
    ctx.attachments.length === 0 &&
    !ctx.hasExternalContent &&
    !ctx.allowEmptySubmit
  ) {
    return;
  }
  ctx.exitFullscreen();
  ctx.onSubmit({
    text: trimmed,
    attachments: ctx.attachments,
    cwd: ctx.cwd,
    forceSend: ctx.isAgentRunning || undefined,
  });
}

interface QueueMessageContext {
  value: string;
  attachments: ComposerAttachment[];
  cwd: string;
  onQueue: ((payload: MessagePayload) => void) | undefined;
  replaceText: (text: string) => void;
  exitFullscreen: () => void;
}

function queueMessageImpl(ctx: QueueMessageContext): void {
  if (!ctx.onQueue) return;
  const trimmed = ctx.value.trim();
  if (!trimmed && ctx.attachments.length === 0) return;
  ctx.exitFullscreen();
  ctx.onQueue({ text: trimmed, attachments: ctx.attachments, cwd: ctx.cwd });
  ctx.replaceText("");
}

function resolveMaxInputHeight(windowHeight: number, compact: boolean): number {
  if (compact) return DEFAULT_MAX_INPUT_HEIGHT;
  if (!Number.isFinite(windowHeight) || windowHeight <= 0) return DEFAULT_MAX_INPUT_HEIGHT;
  return Math.max(DEFAULT_MAX_INPUT_HEIGHT, Math.floor(windowHeight * MAX_INPUT_VIEWPORT_RATIO));
}

interface SendButtonStateInput {
  disabled: boolean;
  isSubmitDisabled: boolean;
  isSubmitLoading: boolean;
  onSubmitLoadingPress: (() => void) | undefined;
  defaultSendBehavior: "interrupt" | "steer" | "queue";
  isAgentRunning: boolean;
}

interface SendButtonStateOutput {
  canPressLoadingButton: boolean;
  isSendButtonDisabled: boolean;
  defaultActionQueues: boolean;
}

function computeSendButtonState(input: SendButtonStateInput): SendButtonStateOutput {
  const canPressLoadingButton =
    input.isSubmitLoading && typeof input.onSubmitLoadingPress === "function";
  const isSendButtonDisabled =
    input.disabled || (!canPressLoadingButton && (input.isSubmitDisabled || input.isSubmitLoading));
  const defaultActionQueues = input.defaultSendBehavior === "queue" && input.isAgentRunning;
  return { canPressLoadingButton, isSendButtonDisabled, defaultActionQueues };
}

interface ResolvedMessageInputProps {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: (payload: MessagePayload) => void;
  hasExternalContent: boolean;
  allowEmptySubmit: boolean;
  submitButtonAccessibilityLabel: string | undefined;
  submitButtonTestID: string | undefined;
  submitIcon: "arrow" | "return";
  isSubmitDisabled: boolean;
  isSubmitLoading: boolean;
  preserveTextOnSubmit: boolean;
  attachments: ComposerAttachment[];
  cwd: string;
  attachmentMenuItems: AttachmentMenuItem[];
  onAttachButtonRef: ((node: View | null) => void) | undefined;
  onAddImages: ((images: ImageAttachment[]) => void) | undefined;
  onPasteFiles: ((files: File[]) => void) | undefined;
  onPasteImages: ((files: readonly NativePastedFile[]) => void) | undefined;
  client: DaemonClient | null;
  placeholder: string | undefined;
  autoFocus: boolean;
  autoFocusKey: string | undefined;
  disabled: boolean;
  leftContent: React.ReactNode;
  beforeTrailingContent: React.ReactNode;
  activeActionContent: React.ReactNode;
  isAgentRunning: boolean;
  defaultSendBehavior: "interrupt" | "steer" | "queue";
  sendShortcut: SendShortcut;
  onQueue: ((payload: MessagePayload) => void) | undefined;
  onSubmitLoadingPress: (() => void) | undefined;
  onKeyPressCallback: ((event: ComposerKeyPressEvent) => boolean) | undefined;
  onSelectionChangeCallback: ((selection: { start: number; end: number }) => void) | undefined;
  onFocusChange: ((focused: boolean) => void) | undefined;
  onHeightChange: ((height: number) => void) | undefined;
  inputWrapperStyle: import("react-native").ViewStyle | undefined;
  attachmentSlot: React.ReactNode;
  inputMode: ComposerInputMode;
  readOnly: boolean;
  textReplacement: TextReplacement;
  submitLabel: string | undefined;
  prompt: PromptLanguage | undefined;
}

function resolveMessageInputProps(props: MessageInputProps): ResolvedMessageInputProps {
  return {
    value: props.value,
    onChangeText: props.onChangeText,
    onSubmit: props.onSubmit,
    hasExternalContent: props.hasExternalContent ?? false,
    allowEmptySubmit: props.allowEmptySubmit ?? false,
    submitButtonAccessibilityLabel: props.submitButtonAccessibilityLabel,
    submitButtonTestID: props.submitButtonTestID,
    submitIcon: props.submitIcon ?? "arrow",
    isSubmitDisabled: props.isSubmitDisabled ?? false,
    isSubmitLoading: props.isSubmitLoading ?? false,
    preserveTextOnSubmit: props.preserveTextOnSubmit ?? false,
    attachments: props.attachments,
    cwd: props.cwd,
    attachmentMenuItems: props.attachmentMenuItems,
    onAttachButtonRef: props.onAttachButtonRef,
    onAddImages: props.onAddImages,
    onPasteFiles: props.onPasteFiles,
    onPasteImages: props.onPasteImages,
    client: props.client,
    placeholder: props.placeholder,
    autoFocus: props.autoFocus ?? false,
    autoFocusKey: props.autoFocusKey,
    disabled: props.disabled ?? false,
    leftContent: props.leftContent,
    beforeTrailingContent: props.beforeTrailingContent,
    activeActionContent: props.activeActionContent,
    isAgentRunning: props.isAgentRunning ?? false,
    defaultSendBehavior: props.defaultSendBehavior,
    sendShortcut: props.sendShortcut,
    onQueue: props.onQueue,
    onSubmitLoadingPress: props.onSubmitLoadingPress,
    onKeyPressCallback: props.onKeyPress,
    onSelectionChangeCallback: props.onSelectionChange,
    onFocusChange: props.onFocusChange,
    onHeightChange: props.onHeightChange,
    inputWrapperStyle: props.inputWrapperStyle,
    attachmentSlot: props.attachmentSlot,
    inputMode: props.inputMode ?? "chat",
    readOnly: props.readOnly ?? false,
    textReplacement: props.textReplacement,
    submitLabel: props.submitLabel,
    prompt: props.prompt,
  };
}

/**
 * Send that stands in for the trailing disc, in fullscreen or while there is nothing to send, is
 * disabled until there is content.
 */
function resolvePresentationSendDisabled(input: {
  standsIn: boolean;
  disabled: boolean;
  hasText: boolean;
  attachments: ComposerAttachment[];
  hasExternalContent: boolean;
  allowEmpty: boolean;
}): boolean {
  return (
    input.disabled || (input.standsIn && !input.allowEmpty && !hasSendableComposerContent(input))
  );
}

function shouldShowFullscreenControl(
  compact: boolean,
  readOnly: boolean,
  overlayVisible: boolean,
  renderedLines: number,
) {
  return compact && !readOnly && !overlayVisible && renderedLines > 2;
}

export const MessageInput = forwardRef<MessageInputRef, MessageInputProps>(
  function MessageInput(props, ref) {
    const {
      value,
      onChangeText,
      onSubmit,
      hasExternalContent,
      allowEmptySubmit,
      submitButtonAccessibilityLabel,
      submitButtonTestID,
      submitIcon,
      isSubmitDisabled,
      isSubmitLoading,
      preserveTextOnSubmit,
      attachments,
      cwd,
      attachmentMenuItems,
      onAttachButtonRef,
      onAddImages,
      onPasteFiles,
      onPasteImages,
      client,
      placeholder,
      autoFocus,
      autoFocusKey,
      disabled,
      leftContent,
      beforeTrailingContent,
      activeActionContent,
      isAgentRunning,
      defaultSendBehavior,
      sendShortcut,
      onQueue,
      onSubmitLoadingPress,
      onKeyPressCallback,
      onSelectionChangeCallback,
      onFocusChange,
      onHeightChange,
      inputWrapperStyle,
      attachmentSlot,
      inputMode,
      readOnly,
      textReplacement,
      submitLabel,
      prompt,
    } = resolveMessageInputProps(props);
    const { isPaneFocused } = useComposerKeyboardScope();
    const mode = resolveComposerInputMode(inputMode);
    const { t } = useTranslation();
    const isCompact = useIsCompactFormFactor();
    const { height: windowHeight } = useWindowDimensions();
    const editingSession = useComposerEditingSession(inputMode, props.editingSession);
    const isFullscreen = useComposerFullscreen(editingSession);
    const maxInputHeight = resolveMaxInputHeight(windowHeight, isCompact);
    const controlSizing = controlSizingForLayout(isCompact);
    const toolbarGlyph = toolbarGlyphsFor(controlSizing).icon;
    const toast = useToast();
    const focusInputKeys = useShortcutKeys("paseo/message-input.focus");
    const [isInputFocused, setIsInputFocused] = useState(false);
    useKeyboardFocusSurface("message-input", isInputFocused && isPaneFocused);
    // Web text is DOM-owned between deferred draft publications. The action button only needs
    // this boundary, so publish empty/non-empty transitions without rerendering for every key.
    const initialHasLiveText = value.trim().length > 0;
    const [hasLiveText, setHasLiveText] = useState(initialHasLiveText);
    const hasLiveTextRef = useRef(initialHasLiveText);
    const rootRef = useRef<View | null>(null);
    const inputWrapperRef = useRef<View | null>(null);
    const textInputRef = useRef<PromptEditorHandle | null>(null);
    const isInputFocusedRef = useRef(false);
    const focusIntentRef = useRef(false);
    const valueRef = useRef(value);
    const selectionRef = useRef({ start: value.length, end: value.length });
    const paneFocusedRef = useRef(isPaneFocused);
    paneFocusedRef.current = isPaneFocused;
    const appliedTextReplacementKeyRef = useRef(textReplacement.key);
    const [promptResetKey, setPromptResetKey] = useState(textReplacement.key);
    const nextPromptResetKey = resolvePromptResetKey(promptResetKey, textReplacement);
    if (nextPromptResetKey !== promptResetKey) setPromptResetKey(nextPromptResetKey);
    // Counted per loaded text; the editor reports again for the next one.
    const [renderedLines, setRenderedLines] = useKeyedState(promptResetKey, 1);
    const updateLiveTextPresence = useCallback((text: string) => {
      const nextHasLiveText = text.trim().length > 0;
      if (hasLiveTextRef.current === nextHasLiveText) return;
      hasLiveTextRef.current = nextHasLiveText;
      setHasLiveText(nextHasLiveText);
    }, []);

    const readInputSnapshot = useCallback(
      () =>
        textInputRef.current?.getSnapshot() ?? {
          text: valueRef.current,
          selection: selectionRef.current,
        },
      [],
    );
    // The compact and desktop screens mount the editor in different trees, so a
    // viewport that crosses the breakpoint remounts it. The draft owner brings the
    // text back; the session brings the caret and focus intent back. On web the
    // owner may still hold an unpublished edit while the new editor mounts, so the
    // caret is placed now against the text on screen and again when the owner's
    // hydrated text arrives.
    const retainedSelectionRef = useRef<{ start: number; end: number } | null>(null);
    // A blurred or replaced input may never report the blur.
    const forgetInputFocus = useStableEvent(() => {
      isInputFocusedRef.current = false;
      setIsInputFocused(false);
      onFocusChange?.(false);
    });
    const boundSessionRef = useRef(editingSession);
    useLayoutEffect(() => {
      // A mounted composer can move to another conversation. Focus and caret belong to the
      // session it left, which recorded them just before this.
      if (boundSessionRef.current !== editingSession) {
        boundSessionRef.current = editingSession;
        textInputRef.current?.blur();
        forgetInputFocus();
      }
      focusIntentRef.current = false;
      retainedSelectionRef.current = null;
      const retained = editingSession.takeEditor();
      if (retained) {
        const text = textInputRef.current?.getText() ?? valueRef.current;
        const selection = resolveRetainedSelection(retained.selection, text.length);
        retainedSelectionRef.current = retained.selection;
        selectionRef.current = selection;
        textInputRef.current?.setSelection(selection);
        if (retained.focused && hasFinePointer()) {
          focusIntentRef.current = true;
          if (paneFocusedRef.current) textInputRef.current?.focus();
        }
      }
      return () => {
        editingSession.retainEditor({
          selection: readInputSnapshot().selection,
          focused: isInputFocusedRef.current || focusIntentRef.current,
        });
      };
    }, [editingSession, forgetInputFocus, readInputSnapshot]);

    const exitFullscreen = useCallback(() => editingSession.setFullscreen(false), [editingSession]);
    const enterFullscreen = useCallback(() => editingSession.setFullscreen(true), [editingSession]);

    // The conversation sizes itself against the inline composer; fullscreen covers it.
    const handleComposerLayout = useCallback(
      (event: LayoutChangeEvent) => {
        if (!isFullscreen) onHeightChange?.(event.nativeEvent.layout.height);
      },
      [isFullscreen, onHeightChange],
    );

    const replaceText = useCallback(
      (nextText: string, selection?: PromptSelection, options?: PromptReplaceOptions) => {
        valueRef.current = nextText;
        updateLiveTextPresence(nextText);
        selectionRef.current = selection ?? { start: nextText.length, end: nextText.length };
        // Clearing the composer starts a fresh history, unless the caller asked for a step.
        if (nextText === "" && options?.undoable !== true) {
          textInputRef.current?.reset();
        } else {
          textInputRef.current?.replaceText(nextText, selectionRef.current, options);
        }
        onChangeText(nextText);
        // iOS does not emit a selection event for a programmatic text replacement.
        onSelectionChangeCallback?.(selectionRef.current);
      },
      [onChangeText, onSelectionChangeCallback, updateLiveTextPresence],
    );

    useLayoutEffect(
      () =>
        editingSession.attachEditor({
          getText: () => textInputRef.current?.getText() ?? valueRef.current,
          replaceText,
          focus: () => textInputRef.current?.focus(),
        }),
      [editingSession, replaceText],
    );

    useImperativeHandle(ref, () => ({
      focus: () => {
        textInputRef.current?.focus();
      },
      isFocused: () => textInputRef.current?.isFocused() ?? false,
      blur: () => {
        textInputRef.current?.blur();
      },
      getText: () => textInputRef.current?.getText() ?? valueRef.current,
      getInputSnapshot: readInputSnapshot,
      replaceText,
      setSelection: (selection) => {
        const text = textInputRef.current?.getText() ?? valueRef.current;
        const clamped = resolveRetainedSelection(selection, text.length);
        selectionRef.current = clamped;
        textInputRef.current?.setSelection(clamped);
      },
      runKeyboardAction: (action) =>
        runMessageInputKeyboardAction(action, {
          focusInput: () => textInputRef.current?.focus(),
        }),
    }));
    // Before paint: a composer that moved to another draft must not act on the last one's text.
    useLayoutEffect(() => {
      if (appliedTextReplacementKeyRef.current === textReplacement.key) return;
      appliedTextReplacementKeyRef.current = textReplacement.key;
      const resetInput = shouldResetPromptInput(valueRef.current, textReplacement, isNative);
      valueRef.current = textReplacement.text;
      updateLiveTextPresence(textReplacement.text);
      const retainedSelection =
        textReplacement.kind === "replace" ? null : retainedSelectionRef.current;
      // Another draft's initial text is followed by its hydrated text, which needs the caret too.
      if (textReplacement.kind !== "initial") retainedSelectionRef.current = null;
      if (resetInput) {
        textInputRef.current?.reset();
      } else if (textReplacement.kind === "replace") {
        textInputRef.current?.replaceText(textReplacement.text);
      }
      if (textReplacement.kind !== "replace") {
        // The editor holds this text with a fresh history, from its keys or the reset above.
        const selection = retainedSelection
          ? resolveRetainedSelection(retainedSelection, textReplacement.text.length)
          : { start: textReplacement.text.length, end: textReplacement.text.length };
        selectionRef.current = selection;
        if (retainedSelection && textReplacement.text !== "") {
          textInputRef.current?.setSelection(selection);
        }
      }
    }, [textReplacement, updateLiveTextPresence]);

    useEffect(() => {
      return () => {
        onFocusChange?.(false);
      };
    }, [onFocusChange]);

    const isConnected = client?.isConnected ?? false;

    // Restore prior editing focus after navigation only for fine pointers.
    // Restoring touch focus would reopen the software keyboard.
    // Read pointer capability when restoring, without making a pointer change itself
    // a focus trigger.
    useLayoutEffect(() => {
      const finePointer = hasFinePointer();
      if (!isPaneFocused && isWeb && !finePointer) {
        // Hiding a retained tab only blurs its editor after the browser renders.
        // A quick return before that frame would otherwise keep touch focus.
        textInputRef.current?.blur();
      } else if (isPaneFocused && focusIntentRef.current && finePointer) {
        textInputRef.current?.focus();
      }
    }, [isPaneFocused]);

    const handleSendMessage = useCallback(() => {
      const liveValue = textInputRef.current?.getText() ?? valueRef.current;
      if (!preserveTextOnSubmit) {
        updateLiveTextPresence("");
      }
      sendMessageImpl({
        value: liveValue,
        attachments,
        hasExternalContent,
        allowEmptySubmit,
        cwd,
        isAgentRunning,
        onSubmit,
        exitFullscreen,
      });
    }, [
      allowEmptySubmit,
      attachments,
      cwd,
      onSubmit,
      isAgentRunning,
      hasExternalContent,
      preserveTextOnSubmit,
      updateLiveTextPresence,
      exitFullscreen,
    ]);

    const handleQueueMessage = useCallback(
      () =>
        queueMessageImpl({
          value: textInputRef.current?.getText() ?? valueRef.current,
          attachments,
          cwd,
          onQueue,
          replaceText,
          exitFullscreen,
        }),
      [attachments, cwd, onQueue, replaceText, exitFullscreen],
    );

    const handleDefaultSendAction = useCallback(() => {
      runDefaultSendAction({
        defaultSendBehavior,
        isAgentRunning,
        onQueue,
        handleSendMessage,
        handleQueueMessage,
      });
      if (hasFinePointer()) {
        textInputRef.current?.focus();
      }
    }, [defaultSendBehavior, isAgentRunning, onQueue, handleQueueMessage, handleSendMessage]);

    const handleAlternateSendAction = useCallback(() => {
      runAlternateSendAction({
        defaultSendBehavior,
        isAgentRunning,
        onQueue,
        handleSendMessage,
        handleQueueMessage,
      });
    }, [defaultSendBehavior, isAgentRunning, handleSendMessage, handleQueueMessage, onQueue]);

    const alternateSendAction = resolveAlternateSendAction({
      defaultSendBehavior,
      isAgentRunning,
      onQueue,
    });

    const handleLongPressSend = useCallback(() => {
      if (alternateSendAction && supportsTouchHaptics) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      }
      handleAlternateSendAction();
    }, [alternateSendAction, handleAlternateSendAction]);

    const handlePaste = useComposerPaste({
      isConnected,
      isSubmitLoading,
      disabled,
      onAddImages,
      onPasteFiles,
      onPasteImages,
    });

    const handleSelectionChange = useCallback(
      (selection: PromptSelection) => {
        selectionRef.current = selection;
        onSelectionChangeCallback?.(selection);
      },
      [onSelectionChangeCallback],
    );

    const hasHardwareKeyboard = useHardwareKeyboardPresent();
    const shouldHandleKeyPress = supportsConfigurableComposerSendKeys;
    const shouldSubmitOnEnter = resolveShouldSubmitOnEnter({
      supportsConfigurableComposerSendKeys,
      hasHardwareKeyboard,
      isElectron: getIsElectron(),
    });
    const composerSubmitBehavior = resolveComposerSubmitBehavior(
      shouldSubmitOnEnter,
      sendShortcut,
      isWeb,
    );

    const handleDesktopKeyPress = useCallback(
      (event: PromptKeyEvent) => {
        handleDesktopKeyPressImpl(event, {
          onKeyPressCallback,
          submitOnEnter: shouldSubmitOnEnter,
          sendShortcut,
          isAgentRunning,
          onQueue,
          isSubmitDisabled,
          isSubmitLoading,
          disabled,
          handleAlternateSendAction,
          handleDefaultSendAction,
        });
      },
      [
        onKeyPressCallback,
        shouldSubmitOnEnter,
        sendShortcut,
        isAgentRunning,
        onQueue,
        isSubmitDisabled,
        isSubmitLoading,
        disabled,
        handleAlternateSendAction,
        handleDefaultSendAction,
      ],
    );

    const primaryActionKind = resolvePrimaryActionKind({
      hasSendableContent: hasSendableComposerContent({
        hasText: hasLiveText,
        attachments,
        hasExternalContent,
      }),
      allowEmptySubmit,
      isAgentRunning,
      isSubmitLoading,
    });
    const { canPressLoadingButton, isSendButtonDisabled, defaultActionQueues } =
      computeSendButtonState({
        disabled,
        isSubmitDisabled,
        isSubmitLoading,
        onSubmitLoadingPress,
        defaultSendBehavior,
        isAgentRunning,
      });
    useIosHardwareKeyboardSubmit({
      isEnabled: isInputFocused && !isSendButtonDisabled,
      onSubmit: handleDefaultSendAction,
    });
    const submitAccessibilityLabel = resolveSubmitAccessibilityLabel({
      submitButtonAccessibilityLabel,
      canPressLoadingButton,
      defaultActionQueues,
      defaultSendBehavior,
      isAgentRunning,
      t,
    });
    const submitAccessibilityHint = resolveSubmitAccessibilityHint({
      canPressLoadingButton,
      alternateSendAction,
      t,
    });

    const sendTooltipLabel = resolveSendTooltipLabel({
      submitButtonAccessibilityLabel,
      defaultActionQueues,
      t,
    });

    const handleInputChange = useCallback(
      (nextValue: string) => {
        valueRef.current = nextValue;
        updateLiveTextPresence(nextValue);
        onChangeText(nextValue);
      },
      [onChangeText, updateLiveTextPresence],
    );

    const handleInputFocus = useCallback(() => {
      focusIntentRef.current = true;
      isInputFocusedRef.current = true;
      setIsInputFocused(true);
      onFocusChange?.(true);
    }, [onFocusChange]);

    const handleInputBlur = useCallback(() => {
      if (paneFocusedRef.current) focusIntentRef.current = false;
      isInputFocusedRef.current = false;
      setIsInputFocused(false);
      onFocusChange?.(false);
    }, [onFocusChange]);

    const handlePasteError = useCallback(
      (message: string) => {
        console.error("[MessageInput] Native paste failed:", message);
        toast.error(t("composer.errors.pasteImageFailed"));
      },
      [t, toast],
    );

    const attachButtonStyle = useCallback(
      ({ hovered, pressed }: { hovered?: boolean; pressed?: boolean }) => [
        styles.attachButton,
        Boolean(hovered || pressed) && styles.iconButtonHovered,
        (!isConnected || disabled) && styles.buttonDisabled,
      ],
      [isConnected, disabled],
    );

    const showFocusBorder = isInputFocused && !readOnly && !disabled;
    const inputWrapperCombinedStyle = useMemo(
      () => [
        styles.inputWrapper,
        Platform.OS !== "ios" && isCompact && !isFullscreen && styles.inputWrapperCompact,
        readOnly && styles.inputWrapperReadOnly,
        showFocusBorder && styles.inputWrapperFocused,
        inputWrapperStyle,
      ],
      [inputWrapperStyle, isCompact, isFullscreen, readOnly, showFocusBorder],
    );
    // Static content grows with its own text instead of the editor's height bounds.
    const readOnlyTextStyle = useMemo(
      () => [styles.readOnlyText, mode.isMonospace && styles.readOnlyTextMonospace],
      [mode.isMonospace],
    );
    // Fullscreen always shows Send; without content it is disabled, and looks it.
    // With nothing to send, a disabled Send holds the trailing disc so the row
    // does not shift when typing starts.
    const sendStandsIn = isFullscreen || primaryActionKind === "none";
    const presentedActionKind: PrimaryActionKind = sendStandsIn ? "send" : primaryActionKind;
    const isPresentedSendDisabled = resolvePresentationSendDisabled({
      standsIn: sendStandsIn,
      disabled: isSendButtonDisabled,
      hasText: hasLiveText,
      attachments,
      hasExternalContent,
      allowEmpty: allowEmptySubmit,
    });
    const sendButtonCombinedStyle = useCallback(
      ({ pressed }: { pressed?: boolean }) => [
        styles.sendButton,
        Boolean(pressed) && styles.discPressed,
        isPresentedSendDisabled && styles.buttonDisabled,
      ],
      [isPresentedSendDisabled],
    );
    const renderAttachButtonIcon = useCallback(
      ({ hovered }: { hovered?: boolean }) => (
        <AttachButtonIcon
          hovered={Boolean(hovered)}
          onAttachButtonRef={onAttachButtonRef}
          glyph={toolbarGlyph}
        />
      ),
      [onAttachButtonRef, toolbarGlyph],
    );

    const sendButton = useMemo(
      () => (
        <PrimaryAction
          kind={presentedActionKind}
          activeActionContent={activeActionContent}
          shouldShow
          canPressLoadingButton={canPressLoadingButton}
          onSubmitLoadingPress={onSubmitLoadingPress}
          onDefaultSendAction={handleDefaultSendAction}
          onLongPressSend={handleLongPressSend}
          isSendButtonDisabled={isPresentedSendDisabled}
          submitAccessibilityLabel={submitAccessibilityLabel}
          submitAccessibilityHint={submitAccessibilityHint}
          sendButtonCombinedStyle={sendButtonCombinedStyle}
          isSubmitLoading={isSubmitLoading}
          submitIcon={submitIcon}
          submitLabel={submitLabel}
          submitButtonTestID={submitButtonTestID}
          glyph={toolbarGlyph}
          sendKeys={resolveSendKeys(sendShortcut)}
          sendTooltipLabel={sendTooltipLabel}
        />
      ),
      [
        presentedActionKind,
        activeActionContent,
        canPressLoadingButton,
        onSubmitLoadingPress,
        handleDefaultSendAction,
        handleLongPressSend,
        isPresentedSendDisabled,
        submitAccessibilityLabel,
        submitAccessibilityHint,
        sendButtonCombinedStyle,
        isSubmitLoading,
        submitIcon,
        submitLabel,
        submitButtonTestID,
        toolbarGlyph,
        sendShortcut,
        sendTooltipLabel,
      ],
    );
    const textSurface = useMemo(
      () => (
        <RenderProfile id="ComposerTextSurface">
          <ComposerTextSurface
            readOnly={readOnly}
            value={
              readOnly
                ? value
                : resolveComposerSurfaceText(
                    valueRef.current,
                    textReplacement,
                    appliedTextReplacementKeyRef.current,
                  )
            }
            resetKey={nextPromptResetKey}
            documentKey={textReplacement.documentKey}
            editorRef={textInputRef}
            monospace={mode.isMonospace}
            minHeight={MIN_INPUT_HEIGHT}
            maxHeight={maxInputHeight}
            readOnlyTextStyle={readOnlyTextStyle}
            placeholder={placeholder ?? t("composer.placeholders.fallback")}
            accessibilityLabel={t(mode.accessibilityLabelKey)}
            onChangeText={handleInputChange}
            onFocus={handleInputFocus}
            onBlur={handleInputBlur}
            editable={!disabled}
            reserveEnter={composerSubmitBehavior === "submit"}
            onKeyPress={shouldHandleKeyPress ? handleDesktopKeyPress : undefined}
            onSelectionChange={handleSelectionChange}
            onPaste={handlePaste}
            onPasteError={handlePasteError}
            fullscreen={isFullscreen}
            compact={isCompact}
            onRenderedLinesChange={setRenderedLines}
            prompt={prompt}
            focusHintVisible={
              !isFullscreen &&
              supportsConfigurableComposerSendKeys &&
              !isInputFocused &&
              !hasLiveText
            }
            focusInputKeys={focusInputKeys}
            focusHintLabel={t("composer.input.focusHint", {
              shortcut: focusInputKeys ? formatShortcut(focusInputKeys[0], getShortcutOs()) : "",
            })}
          />
        </RenderProfile>
      ),
      [
        readOnly,
        textReplacement,
        nextPromptResetKey,
        mode.isMonospace,
        maxInputHeight,
        readOnlyTextStyle,
        placeholder,
        t,
        mode.accessibilityLabelKey,
        handleInputChange,
        handleInputFocus,
        handleInputBlur,
        disabled,
        composerSubmitBehavior,
        shouldHandleKeyPress,
        handleDesktopKeyPress,
        handleSelectionChange,
        handlePaste,
        handlePasteError,
        isFullscreen,
        isCompact,
        isInputFocused,
        hasLiveText,
        value,
        focusInputKeys,
        prompt,
        setRenderedLines,
      ],
    );
    const leadingEdge = resolveComposerLeadingEdge({
      showsAttach: mode.showAttachments,
      showsAgentControls: leftContent != null,
    });
    // The trailing control is always a disc: Send or Stop.
    const trailingEdge = "disc";
    const buttonRowStyle = useMemo(
      () => [
        styles.buttonRow,
        {
          marginLeft: -composerToolbarOverhang(leadingEdge, controlSizing),
          marginRight: -composerToolbarOverhang(trailingEdge, controlSizing),
        },
      ],
      [controlSizing, leadingEdge, trailingEdge],
    );
    const toolbar = useMemo(
      () => (
        <View style={isFullscreen ? styles.hiddenToolbar : buttonRowStyle}>
          {/* Toolbar left: attachment button + agent controls */}
          <View style={styles.leftButtonGroup}>
            {!isFullscreen && (
              <AttachmentDropdown
                visible={mode.showAttachments}
                isConnected={isConnected}
                disabled={disabled}
                attachButtonStyle={attachButtonStyle}
                renderAttachButtonIcon={renderAttachButtonIcon}
                attachmentMenuItems={attachmentMenuItems}
                addAttachmentLabel={t("composer.input.addAttachment")}
              />
            )}
            {leftContent}
          </View>

          {/* Right: the trailing action (send or stop) */}
          {!isFullscreen && (
            <View style={styles.rightButtonGroup}>
              {beforeTrailingContent}
              <View style={styles.trailingDisc}>{sendButton}</View>
            </View>
          )}
        </View>
      ),
      [
        buttonRowStyle,
        isFullscreen,
        mode.showAttachments,
        isConnected,
        disabled,
        attachButtonStyle,
        renderAttachButtonIcon,
        attachmentMenuItems,
        t,
        leftContent,
        beforeTrailingContent,
        sendButton,
      ],
    );
    return (
      <View
        ref={rootRef}
        style={
          isFullscreen
            ? styles.fullscreenContainer
            : [styles.container, Platform.OS === "ios" && isCompact && styles.inputWrapperCompact]
        }
        testID="message-input-root"
        // The editor's native parent is its nearest stacking-context ancestor. Inline
        // iOS styles here (shadow) and on the input wrapper (clipping) form one and the
        // fullscreen styles do not, so without these the toggle re-parents the editor
        // and UIKit drops its focus and keyboard.
        collapsable={false}
        onLayout={handleComposerLayout}
      >
        <MessageInputAutoFocus
          enabled={autoFocus}
          autoFocusKey={autoFocusKey}
          textInputRef={textInputRef}
        />
        <ComposerInputPresentation
          fullscreen={isFullscreen}
          controlSizing={controlSizing}
          surface={textSurface}
          toolbar={toolbar}
          send={sendButton}
          error={props.submissionError}
          onExit={exitFullscreen}
          inputWrapperRef={inputWrapperRef}
          inputWrapperStyle={inputWrapperCombinedStyle}
          inputPointerEvents="auto"
          attachmentSlot={attachmentSlot}
          showFullscreenButton={shouldShowFullscreenControl(
            isCompact,
            readOnly,
            false,
            renderedLines,
          )}
          onEnter={enterFullscreen}
          overlay={null}
        />
      </View>
    );
  },
);

const styles = StyleSheet.create((theme: Theme) => ({
  container: {
    flexShrink: 1,
    position: "relative",
  },
  fullscreenContainer: {
    flex: 1,
    position: "relative",
  },
  inputWrapper: {
    ...(Platform.OS === "ios" ? { overflow: "hidden" as const } : {}),
    flexShrink: 1,
    flexDirection: "column",
    gap: COMPOSER_ROW_GAP,
    backgroundColor: theme.colors.surface1,
    borderWidth: COMPOSER_BORDER_WIDTH,
    borderColor: theme.colors.border,
    borderRadius: COMPOSER_CORNER_RADIUS,
    paddingTop: COMPOSER_PADDING_TOP,
    paddingBottom: COMPOSER_PADDING_BOTTOM,
    paddingHorizontal: COMPOSER_PADDING_HORIZONTAL,
    ...(isWeb
      ? {
          transitionProperty: "border-color",
          transitionDuration: "200ms",
          transitionTimingFunction: "ease-in-out",
        }
      : {}),
  },
  // Lifts the composer off the chat it sits under on phones.
  inputWrapperCompact: {
    ...theme.shadow.sm,
  },
  // Dotted says "this surface is the same box, but there is nothing to type
  // into it" without swapping the border colour, which reads as an error state.
  inputWrapperReadOnly: {
    borderStyle: "dotted",
  },
  // A neutral step up from the resting `border`, never the accent. There is no hover
  // step: `surface3` is fainter than the resting border in the pure black theme.
  inputWrapperFocused: {
    borderColor: theme.colors.borderFocus,
  },
  fullscreenTextSurface: { flex: 1, minHeight: 0 },
  textInputScrollWrapper: {
    flexShrink: 1,
    position: "relative",
  },
  focusHintText: {
    position: "absolute",
    top: 0,
    right: 0,
    paddingLeft: theme.spacing[2],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    opacity: 0.5,
  },
  unmeasuredFocusHint: { opacity: 0 },
  // Matches the editor's text so a draft keeps its place when the composer turns read-only.
  readOnlyText: {
    flexShrink: 1,
    width: "100%",
    minHeight: MIN_INPUT_HEIGHT,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.content,
    fontWeight: theme.fontWeight.normal,
    // Native leaves the font's own line box, as the editor does.
    lineHeight: isWeb ? composerLineHeight(theme) : undefined,
  },
  readOnlyTextMonospace: {
    fontFamily: theme.fontFamily.mono,
  },
  hiddenToolbar: { display: "none" },
  // The row keeps a full touch target's height; its disc-sized controls centre in it.
  buttonRow: {
    minHeight: TOOLBAR_CONTROL_HEIGHT,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  leftButtonGroup: {
    minWidth: 0,
    flexShrink: 1,
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: TOOLBAR_CONTROL_GAP,
  },
  rightButtonGroup: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: TOOLBAR_CONTROL_GAP,
  },
  // Touch-sized the row's highlights touch, but the disc is always painted, so a pressed neighbour
  // keeps clear of it instead of merging with it.
  trailingDisc: {
    marginLeft: bySizing({ touch: theme.spacing[1.5], pointer: 0 }),
  },
  // Touch-sized the plus is all thin arms, so beside the picker's glyph the same gap reads wider.
  // Its highlight can overlap the picker's: only one control is ever pressed.
  attachButton: {
    ...toolbarSlot(),
    marginRight: bySizing({ touch: -2, pointer: 0 }),
    borderRadius: theme.borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  attachButtonAnchor: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  sendButton: {
    minWidth: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  sendButtonDisc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  sendButtonDiscLabeled: {
    minWidth: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  sendButtonLabel: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.accentForeground,
  },
  iconButtonHovered: {
    backgroundColor: theme.colors.surface2,
  },
  discPressed: {
    opacity: 0.7,
  },
  tooltipRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
})) as unknown as Record<string, object>;

const ThemedPlus = withUnistyles(Plus);
const ThemedArrowUp = withUnistyles(ArrowUp);
const ThemedCornerDownLeft = withUnistyles(CornerDownLeft);
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);

const iconForegroundMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const iconForegroundMutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const iconAccentForegroundMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });
