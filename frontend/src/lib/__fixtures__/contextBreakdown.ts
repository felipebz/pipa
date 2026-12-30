import type { ContextBreakdown } from '../context'

/** What omp 19.9.0 answered to get_context_breakdown after a file read, a long shell output and some reasoning. */
export const breakdown: ContextBreakdown & { thresholdTokens?: number } = {
  contextWindow: 200000,
  usedTokens: 6204,
  autoCompactBufferTokens: 30000,
  freeTokens: 163796,
  thresholdTokens: 170000,
  categories: [
    { id: 'system-prompt', label: 'System Prompt', tokens: 2109 },
    { id: 'instruction-files', label: 'Instruction Files', tokens: 0 },
    { id: 'skills', label: 'Skills', tokens: 0 },
    { id: 'built-in-tools', label: 'Built-in Tools', tokens: 3236 },
    { id: 'custom-tools', label: 'Custom Tools', tokens: 0 },
    { id: 'user-messages', label: 'User / Developer Messages', tokens: 7 },
    { id: 'assistant-messages', label: 'Assistant Messages', tokens: 156 },
    { id: 'assistant-thinking', label: 'Assistant Thinking', tokens: 13 },
    { id: 'tool-calls', label: 'Tool Calls', tokens: 10 },
    { id: 'tool-output', label: 'Tool Output', tokens: 673 },
  ],
}
