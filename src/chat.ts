export const maxChatInput = 2000;

export const chatActions = {
  stage: 'Stage file',
  commit: 'Commit staged files',
  branch: 'Open create-branch dialog',
  switch: 'Open branch picker',
  fetch: 'Fetch remote updates',
  pull: 'Pull into current branch',
  push: 'Push current branch',
  publish: 'Open upload flow',
  openPullForm: 'Open pull request form'
} as const;

export type ChatAction = keyof typeof chatActions;
export type ChatTurn = { role: 'user' | 'assistant'; text: string };
export type ChatInstruction = { action: ChatAction; value?: string };

export const chatInstructions = [
  'You are GitTree, a friendly Git and GitHub assistant for VS Code beginners.',
  'Explain terms in plain language. Answer from the supplied Git status when relevant.',
  'Return exactly one JSON object with keys "reply", "action", and "value".',
  'For an explicit instruction, set "action" to one available action and "value" to its argument.',
  'For a question, an unavailable action, or an ambiguous request, set "action" to "none" and "value" to an empty string.',
  'Describe suggestions in the future tense. You cannot perform any actions yourself.',
  'For "stage", value must be the exact single relative file path explicitly requested by the user.',
  'For "commit", value is the proposed commit message. Commit includes already staged files only.',
  'For "branch", value is an optional name to prefill. Switch opens the branch picker.',
  'Publish and openPullForm open the existing interactive dialogs. All actions require user review.',
  'Use an empty string when an action takes no argument. Never suggest shell commands, force pushes, deletion, or credential changes.',
  'Example when stage is available and the user says "Stage README.md": {"reply":"Review staging README.md.","action":"stage","value":"README.md"}.',
  'Example when the user asks "What is staging?": {"reply":"Staging selects files for your next commit.","action":"none","value":""}.'
].join(' ');

export function parseChatReply(source: string): { reply: string; instruction?: ChatInstruction } {
  const text = source.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '');
  let object: unknown;
  try {
    object = JSON.parse(text);
  } catch {
    return { reply: text.slice(0, 4000) || 'The model returned an empty response. Try again.' };
  }

  if (!object || typeof object !== 'object' || Array.isArray(object)) {
    return { reply: 'The model did not return a usable reply. Try again.' };
  }
  const data = object as Record<string, unknown>;
  const reply = typeof data.reply === 'string' && data.reply.trim()
    ? data.reply.trim().slice(0, 4000) : 'The model did not explain its reply. Try rephrasing your request.';
  if (typeof data.action !== 'string' || !Object.hasOwn(chatActions, data.action)) return { reply };

  const action = data.action as ChatAction;
  const value = typeof data.value === 'string' ? data.value.trim() : undefined;
  if (action === 'stage' || action === 'commit') {
    if (!value || value.length > 1000 || value.includes('\0')) return { reply };
    return { reply, instruction: { action, value } };
  }
  if (action === 'branch' && value && value.length <= 200 && !/^[\x2D]|[\x00-\x20\x7F]/.test(value)) {
    return { reply, instruction: { action, value } };
  }
  return { reply, instruction: { action } };
}
