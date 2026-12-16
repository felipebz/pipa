/**
 * English strings, the default and the reference: every other locale must
 * have the same keys. `{name}` is a parameter; keys ending in `.one`/`.other`
 * are picked by the plural rules of the active locale (see tn()).
 */
const en = {
  // App shell
  'app.processExited': 'The omp process exited.',
  'app.processExitedReason': 'The omp process exited: {reason}',
  'app.exited': 'exited',
  'app.newSession': 'New session',
  'app.newSessionHint': 'Start over in this tab',
  'app.subagents': 'Subagents',
  'app.subagentsHint': 'Subagents (Ctrl+J)',
  'app.reopen': 'Reopen',
  'app.openLink': 'Open link',
  'app.starting': 'Starting omp…',
  'app.pickFolder': 'Open project',
  'app.restarting': 'omp stopped; restarting (attempt {attempt} of {max})…',
  'app.restartingManual': 'Restarting omp…',
  'app.restartDetails': 'Details',

  // Chat
  'chat.hello': 'What are we working on?',
  'chat.hintBefore': 'Type a message, or use',
  'chat.hintAfter': 'for commands.',
  'chat.working': 'Working…',
  'chat.jump': '↓ Jump to latest',

  // Composer
  'composer.queuedNow': 'now',
  'composer.queuedLater': 'later',
  'composer.placeholder': 'Ask omp anything…',
  'composer.placeholderBusy': 'Steer the agent (Enter) or queue a message (Alt+Enter)…',
  'composer.model': 'model',
  'composer.modelHint': 'Model (Alt+M)',
  'composer.thinking': 'thinking: {level}',
  'composer.thinkingDefault': 'default',
  'composer.thinkingHint': 'Thinking level',
  'composer.noLevels': 'This model has no thinking levels.',
  'composer.context': '{used} of {total} tokens',
  'composer.stop': '■ Stop',
  'composer.stopHint': 'Stop (Esc)',
  'composer.sendHint': 'Send (Enter)',
  'composer.subagentsRunning': '{n} subagents running',
  'composer.cancelSubagents': 'Cancel subagents ({n})',

  // Dialogs
  'dialog.permission': 'Permission required',
  'dialog.choose': 'Choose an option',
  'dialog.no': 'No',
  'dialog.yes': 'Yes',
  'dialog.cancel': 'Cancel',
  'dialog.send': 'Send',
  'dialog.question': 'The agent has a question',
  'dialog.otherAnswer': 'Other answer…',
  'dialog.skip': 'Skip',
  'dialog.answer': 'Answer',
  'dialog.unsupported': 'Unsupported request: {method}',
  'dialog.dismiss': 'Dismiss',
  'dialog.queued': '+{n} queued',
  'form.other': 'Other…',

  // Messages
  'message.internal': 'Internal omp message',
  'message.attachment': 'attachment',
  'message.thinkingLive': 'Thinking…',
  'message.thinking': 'Thinking',
  'message.copy': 'copy',
  'message.copied': 'copied',
  'message.plainText': 'text',
  'message.tokens': '{n} tokens',
  'message.aborted': 'interrupted',
  'message.notice': 'Notice: {type}',
  'message.systemNotice': 'System notice',

  // Model picker
  'models.search': 'Search models (provider/ filters, @ lists roles)',
  'models.none': 'No models found.',
  'models.overContext': 'context exceeded',

  // Sidebar
  'sidebar.openFolder': 'Open folder (Ctrl+O)',
  'sidebar.newConversation': 'New conversation (Ctrl+T)',
  'sidebar.open': 'Open',
  'sidebar.subagents': '{n} subagents',
  'sidebar.waiting': 'waiting for you',
  'sidebar.close': 'Close (Ctrl+W)',
  'sidebar.conversations': 'Conversations',
  'sidebar.scope': 'Scope',
  'sidebar.folder': 'Folder',
  'sidebar.all': 'All',
  'sidebar.openFolderToFilter': 'Open a folder to filter',
  'sidebar.filter': 'Filter…',
  'sidebar.branches': '{n} branches',
  'sidebar.noneInFolder': 'No conversations in this folder.',
  'sidebar.showAll': 'Show all',
  'sidebar.nothing': 'Nothing here.',
  'sidebar.language': 'Language',

  // Subagents
  'subagents.running': 'running',
  'subagents.completed': 'completed',
  'subagents.failed': 'failed',
  'subagents.aborted': 'cancelled',
  'subagents.runningCount': '{n} running',
  'subagents.closePanel': 'Close panel',
  'subagents.cancel': 'Cancel',
  'subagents.task': 'Task',
  'subagents.waitingEvents': 'Waiting for events…',
  'subagents.noTranscript': 'No transcript available.',
  'subagents.steerPlaceholder': 'Send an instruction to this agent…',
  'subagents.send': 'Send',
  'subagents.steerSent': 'Instruction sent: {text}',
  'subagents.emptyBefore': 'No subagents in this conversation yet. When omp uses the',
  'subagents.emptyAfter': ' tool, they show up here.',

  // Tools
  'tool.bash': 'Shell',
  'tool.read': 'Read',
  'tool.edit': 'Edit',
  'tool.write': 'Write',
  'tool.grep': 'Search',
  'tool.glob': 'Files',
  'tool.find': 'Find',
  'tool.task': 'Subagents',
  'tool.todo': 'Tasks',
  'tool.web_search': 'Web search',
  'tool.eval': 'Eval',
  'tool.ask': 'Question',
  'tool.wait': 'Wait',
  'tool.lsp': 'LSP',
  'tool.browser': 'Browser',
  'tool.in': '{pattern}  in  {path}',
  'tool.agents.one': '{n} agent',
  'tool.agents.other': '{n} agents',
  'tool.askWaiting': 'waiting for your answer',
  'tool.askAnswered': 'answered',
  'tool.output': 'Tool output',

  // Tab state
  'tab.newConversation': 'New conversation',
  'tab.historyFailed': 'Could not load the history: {error}',
  'tab.modelError': 'The model returned an error.',
  'tab.extensionError': 'Extension {path}: {error}',
  'tab.eventDropped': 'omp dropped an event that was too large.',
  'tab.compacting': 'Compacting context…',
  'tab.retrying': 'Retrying ({attempt}/{max})…',
  'tab.loginLink': 'Open the link to continue signing in.',
  'tab.cancelSubagentsFailed': 'Could not cancel some subagents: {errors}',
  'tab.restarted': 'omp was restarted.',
  'tab.restartedLost': 'omp was restarted; the reply in progress was lost.',
  'tab.restartedNewSession': 'This conversation had not been saved yet, so omp started a new one.',

  // Welcome
  'welcome.lead': 'Open a project to start a conversation with oh-my-pi.',
  'welcome.openFolder': 'Open folder…',
  'welcome.recent': 'Recent projects',

  // Time
  'time.now': 'now',
}

export type Key = keyof typeof en
export default en
