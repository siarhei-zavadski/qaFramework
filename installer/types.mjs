/** @fileoverview Installer state and the steps shared by planners and executors. */

/**
 * @typedef {'install' | 'update' | 'uninstall' | 'doctor' | 'help'} Command
 * @typedef {'user' | 'local' | 'project'} Scope
 * @typedef {'config' | 'plugin'} CursorMode
 * @typedef {'claude' | 'cursor'} Harness
 */

/**
 * @typedef {object} Options
 * @property {Command} command
 * @property {boolean} claude
 * @property {boolean} cursor
 * @property {Scope | undefined} scope
 * @property {CursorMode | undefined} cursorMode
 * @property {string | undefined} source
 * @property {boolean} yes
 * @property {boolean} dryRun
 * @property {boolean} [cliOnly]
 * @property {boolean} smoke
 */

/**
 * @typedef {object} ClaudePlugin
 * @property {string} id
 * @property {string} scope
 * @property {boolean} enabled
 * @property {string | undefined} installPath
 * @property {string | undefined} readFromFolder
 * @property {string | undefined} projectPath
 */

/**
 * @typedef {object} ClaudeEnv
 * @property {string | undefined} version
 * @property {Array<Record<string, unknown>>} marketplaces
 * @property {boolean} [marketplaceListFailed]
 * @property {ClaudePlugin[]} plugins
 * @property {boolean} [pluginListFailed]
 */

/**
 * @typedef {object} Clone
 * @property {string} path
 * @property {'absent' | 'clone' | 'other'} state
 * @property {string | undefined} origin
 * @property {boolean} dirty
 */

/**
 * @typedef {object} McpServer
 * @property {string} command
 * @property {string[]} args
 */

/**
 * Relative to the Cursor root this run installs from. `dangling` and
 * `other-root` point at a qaFramework tree that is gone or elsewhere.
 * @typedef {'missing' | 'ours' | 'dangling' | 'other-root' | 'foreign'} EntryState
 */

/**
 * @typedef {object} Link
 * @property {string} path
 * @property {string} target
 * @property {EntryState} state
 * @property {string | undefined} otherRoot
 */

/**
 * @typedef {object} CursorEnv
 * @property {boolean} home
 * @property {string | undefined} cli
 * @property {string | undefined} cliVersion
 * @property {boolean | undefined} localPlugins
 * @property {Clone} plugin
 * @property {Clone} copy
 * @property {string} root
 * @property {string} mcpFile
 * @property {EntryState | 'stale-node' | 'invalid'} mcpState
 * @property {McpServer | undefined} mcpServer
 * @property {string | undefined} mcpOtherRoot
 * @property {string | undefined} mcpError
 * @property {boolean} mcpComments
 * @property {Link[]} links
 * @property {Link[]} extraLinks
 * @property {string[]} marketplaceCopies
 */

/**
 * @typedef {object} Env
 * @property {string} root
 * @property {'checkout' | 'package'} mode
 * @property {boolean} hasManifests
 * @property {string} source
 * @property {string} cloneUrl
 * @property {boolean} sourceDirty
 * @property {boolean} git
 * @property {boolean} tty
 * @property {string} cwd
 * @property {string} node
 * @property {ClaudeEnv} claude
 * @property {CursorEnv} cursor
 */

/**
 * @typedef {{kind: 'run', harness: Harness, cmd: string, args: string[],
 *   cwd?: string, json?: boolean, recheckMarketplace?: boolean}} RunStep
 * @typedef {RunStep
 *   | {kind: 'remove', harness: Harness, path: string}
 *   | {kind: 'link', harness: Harness, path: string, target: string}
 *   | {kind: 'unlink', harness: Harness, path: string}
 *   | {kind: 'mcp-set', harness: Harness, file: string, server: McpServer, expected: McpServer | undefined}
 *   | {kind: 'mcp-remove', harness: Harness, file: string, expected: McpServer | undefined}
 *   | {kind: 'verify', harness: Harness, mode?: CursorMode, scope?: string}
 *   | {kind: 'note' | 'skip' | 'stop', harness: Harness, text: string}} Step
 */

/**
 * @typedef {object} Result
 * @property {boolean} ok
 * @property {string} message
 */
/** @typedef {(options: Options, env: Env, steps: Step[]) => void} Planner */
/**
 * @typedef {object} Check
 * @property {'ok' | 'warn' | 'fail' | 'skip'} status
 * @property {Harness | 'node'} harness
 * @property {string} text
 */

export {};
