/** How far the platform confirmed an SRE Agent finding: one color and one shape per level, used on every screen.
    Kept apart from severity colors (red / amber), so "Major" and "partly confirmed" never look alike. */
export const CONF_COLOR: Record<string, string> = { good: "#2ab06f", warn: "#4fb3c9", bad: "#8a93a3" };
export const CONF_SHAPE: Record<string, string> = { good: "●", warn: "◐", bad: "○" };
