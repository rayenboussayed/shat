import * as stylex from "@stylexjs/stylex";

import { tokens } from "../styles/tokens.stylex.ts";

const styles = stylex.create({
  panel: {
    marginTop: tokens.spacingMedium,
    padding: tokens.spacingSmall,
    borderWidth: tokens.borderWidthThin,
    borderStyle: "solid",
    borderColor: tokens.colorBorder,
    borderRadius: tokens.radiusMedium,
  },
  title: {
    fontWeight: 700,
  },
  status: {
    marginTop: tokens.spacingSmall,
    color: tokens.colorMuted,
  },
});

/**
 * Read-only panel reporting that the device identity is not yet verified.
 *
 * No verification claim is made; encryption and identity verification are not
 * implemented in this build.
 *
 * @returns The rendered safety-number panel.
 */
export function SafetyNumberPanel() {
  return (
    <section {...stylex.props(styles.panel)} aria-label="Safety number">
      <h2 {...stylex.props(styles.title)}>Safety number</h2>
      <p>Device identity is not yet verified. Verification is not implemented in this build.</p>
      <p {...stylex.props(styles.status)} role="status">
        Status: unverified
      </p>
    </section>
  );
}
