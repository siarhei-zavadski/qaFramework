/** @fileoverview Encode an MCP request. */

export const rpc = (id: number, method: string, params: object) =>
  JSON.stringify({jsonrpc: '2.0', id, method, params});
