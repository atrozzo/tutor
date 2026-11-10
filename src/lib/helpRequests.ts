/**
 * The quick-help buttons in the chat (S10). Each sends a kind; the server turns
 * it into this exact sentence, which becomes the student's message. The tutor
 * rules say how to answer each one. No imports: used on server and browser.
 */
export const HELP_REQUESTS = {
  again: { label: "Explain again", message: "Can you explain that again in a different way, please?" },
  simpler: { label: "Simpler please", message: "Can you make that simpler, please?" },
  example: { label: "Give me an example", message: "Can you give me an example, please?" },
  hint: { label: "Hint", message: "Can I have a hint, please? Just a hint, not the answer." },
} as const;

export type HelpKind = keyof typeof HELP_REQUESTS;
export const HELP_KINDS = Object.keys(HELP_REQUESTS) as HelpKind[];
