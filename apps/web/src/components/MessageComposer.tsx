/* eslint-disable no-restricted-syntax -- S5a freeze: existing createElement call sites stay; JSX enforced for new files only. */
import { createElement, useEffect, useRef, useState } from "react";
import {
  DEFAULT_RECIPIENT_DEVICE_ID,
  DEMO_ENVELOPE_LABEL,
  SEND_FAILED_STATUS,
  SEND_SUCCESS_STATUS,
} from "shat-api-types";
import { api } from "../lib/api.ts";
import { derivePlaceholderEnvelope } from "../lib/envelope.ts";
import * as stylex from "@stylexjs/stylex";
import { tokens } from "../styles/tokens.stylex.ts";

const styles = stylex.create({
  form: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingSmall,
    marginTop: tokens.spacingMedium,
  },
  label: {
    fontWeight: 600,
  },
  textarea: {
    minHeight: "5rem",
    padding: tokens.spacingSmall,
    borderWidth: tokens.borderWidthThin,
    borderStyle: "solid",
    borderColor: tokens.colorBorder,
    borderRadius: tokens.radiusMedium,
    fontFamily: "inherit",
    ":focus-visible": {
      outlineWidth: tokens.focusRingWidth,
      outlineStyle: "solid",
      outlineColor: tokens.colorFocus,
      outlineOffset: tokens.focusRingOffset,
    },
  },
  button: {
    alignSelf: "flex-start",
    padding: `${tokens.spacingSmall} ${tokens.spacingMedium}`,
    borderWidth: 0,
    borderRadius: tokens.radiusMedium,
    backgroundColor: tokens.colorAccent,
    color: tokens.colorOnAccent,
    cursor: "pointer",
    ":focus-visible": {
      outlineWidth: tokens.focusRingWidth,
      outlineStyle: "solid",
      outlineColor: tokens.colorFocus,
      outlineOffset: tokens.focusRingOffset,
    },
  },
  demo: {
    color: tokens.colorMuted,
    fontWeight: 600,
  },
  note: {
    marginTop: tokens.spacingSmall,
  },
  status: {
    marginTop: tokens.spacingSmall,
  },
});

/**
 * Props for {@link MessageComposer}.
 */
export interface MessageComposerProps {
  readonly recipientDeviceId?: string;
  readonly conversationId?: string;
}

/**
 * Composer that submits a placeholder (non-E2EE) placeholder envelope.
 *
 * @param props - Optional recipient and conversation identifiers.
 * @returns The rendered composer form.
 */
export function MessageComposer(props: MessageComposerProps) {
  const recipientDeviceId = props.recipientDeviceId ?? DEFAULT_RECIPIENT_DEVICE_ID;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  async function handleSubmit(event: { preventDefault(): void }) {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed.length === 0 || sending) {
      return;
    }
    setSending(true);
    setStatus(null);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const envelope = derivePlaceholderEnvelope(trimmed);
      const expiry = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const body = {
        recipientDeviceId,
        envelope,
        expiry,
        ...(props.conversationId !== undefined
          ? { conversationId: props.conversationId }
          : {}),
      };
      const { error } = await api.POST("/mailbox", {
        body,
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      if (error !== undefined) {
        if (!controller.signal.aborted) {
          setStatus(SEND_FAILED_STATUS);
        }
        return;
      }
      if (!controller.signal.aborted) {
        setText("");
        setStatus(SEND_SUCCESS_STATUS);
      }
    } catch {
      if (!controller.signal.aborted) {
        setStatus(SEND_FAILED_STATUS);
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      if (!controller.signal.aborted) {
        setSending(false);
      }
    }
  }

  return createElement(
    "form",
    { ...stylex.props(styles.form), onSubmit: handleSubmit, "aria-label": "Message composer" },
    createElement(
      "label",
      { ...stylex.props(styles.label), htmlFor: "message-body" },
      "Message (demo, not encrypted)",
    ),
    createElement("textarea", {
      id: "message-body",
      ...stylex.props(styles.textarea),
      value: text,
      onChange: (event: { target: { value: string } }) => setText(event.target.value),
    }),
    createElement(
      "p",
      { ...stylex.props(styles.demo) },
      DEMO_ENVELOPE_LABEL,
    ),
    createElement(
      "p",
      { ...stylex.props(styles.note) },
      "Ghost Mode avoids local storage only. Sending stores this envelope on the server.",
    ),
    createElement(
      "button",
      {
        type: "submit",
        ...stylex.props(styles.button),
        disabled: sending || text.trim().length === 0,
      },
      sending ? "Sending…" : "Send",
    ),
    status !== null
      ? createElement("p", { ...stylex.props(styles.status), role: "status" }, status)
      : null,
  );
}