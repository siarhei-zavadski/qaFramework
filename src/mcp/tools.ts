/** @fileoverview Public MCP prompt, tool schemas and limits. */

import {inputOptions} from '../cli/io.ts';
import {guideModes, sectionNames} from '../guide.ts';
import {REFERENCE_SPEC} from './paths.ts';

interface InputSchema {
  type: 'object';
  properties: Record<string, object>;
  required: string[];
  additionalProperties: false;
}

interface Tool {
  name: string;
  description: string;
  inputSchema: InputSchema;
}

export const SERVER_INSTRUCTIONS =
  'For a QA review read the qa entry once. Call qa_workflow with step=start. Follow each returned next step with its token until complete or blocked.';

export const TIMEOUT_MS = 120_000;
export const MAX_RESPONSE_CHARS = 100_000;

const FLAGS: Record<string, string> = {
  spec: 'Spec file inside cwd, or the reference spec.',
  out: 'New relative .json file under generated/ in cwd. Unicode letters and internal spaces are allowed. Existing files are never replaced. Reserve .system.json for pairwise companions. Omit to return JSON.',
  name: 'Single-field shorthand without a spec: the field name.',
  type: 'Single-field shorthand: number, string or enum.',
  min: 'Single-field shorthand: the minimum, or minLength for a string.',
  max: 'Single-field shorthand: the maximum, or maxLength for a string.',
  step: 'Single-field shorthand: the smallest increment.',
  values: 'Single-field shorthand: comma-separated valid values.',
  invalid: 'Single-field shorthand: comma-separated invalid values.',
  bva: 'Edited bva.json inside cwd. The tool uses it instead of the derived values.',
  ep: 'Edited ep.json inside cwd. The tool uses it instead of the derived values.',
  verify:
    'Suite file inside cwd. Omit out. The tool audits the suite and does not generate cases.',
  strength: 'Combination strength t. It overrides the spec.',
  debug: 'Add the coverage report to the output.',
};

function schema(flags: string[]): InputSchema {
  const properties: Record<string, object> = {
    cwd: {
      type: 'string',
      description: 'Absolute workspace root. Relative paths start from it.',
    },
  };
  for (const flag of flags) {
    const type = flag === 'debug' ? 'boolean' : ['string', 'number'];
    properties[flag] = {type, description: FLAGS[flag]};
  }
  return {
    type: 'object',
    properties,
    required: ['cwd'],
    additionalProperties: false,
  };
}

const SPEC_FLAGS = Object.keys(inputOptions);
export const QA_PROMPT = {
  name: 'qa',
  description:
    'Adapt QA to any requirement, artifact or behavior. The host reads sources and selects available tools.',
  arguments: [
    {
      name: 'requirement',
      description:
        'Task, link, tracker ID, text, export, repo or diff to review.',
    },
    {
      name: 'mode',
      description:
        'Omit for the QA workflow. Use design, repo or change for the full text.',
    },
  ],
};

// Plugin users never see AGENTS.md, so the tool descriptions carry the limits.
const LIMITS =
  ` The server stops a run after ${TIMEOUT_MS / 1000} s. stdout and stderr ` +
  `each stop at ${MAX_RESPONSE_CHARS.toLocaleString('en-US')} characters, so ` +
  'use `out` for large results.';

export const TOOLS: Tool[] = [
  {
    name: 'qa_handoff',
    description:
      'Return QA evidence only. Resend the spec and original inputs for select. No files or session storage.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: {type: 'object', required: ['fields']},
        verify: {
          type: 'array',
          items: {type: 'object', required: ['id', 'input']},
        },
        revision: {type: 'string'},
        sources: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'available'],
            properties: {
              id: {type: 'string'},
              available: {type: 'boolean'},
              version: {type: 'string'},
              reference: {type: 'string'},
            },
          },
        },
        claims: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'statement', 'confidence', 'sourceIds'],
            properties: {
              id: {type: 'string'},
              statement: {type: 'string'},
              confidence: {
                enum: ['confirmed', 'assumed', 'unknown', 'conflicting'],
              },
              sourceIds: {type: 'array', items: {type: 'string'}},
              dependsOn: {type: 'array', items: {type: 'string'}},
            },
          },
        },
        actual: {type: 'object'},
        observationSource: {type: 'string'},
        suiteId: {type: 'string'},
        snapshotId: {type: 'string'},
        view: {enum: ['full', 'summary', 'select']},
        caseIds: {type: 'array', items: {type: 'string'}},
      },
      required: ['spec'],
      additionalProperties: false,
    },
  },
  {
    name: 'bva',
    description:
      'Boundary value analysis: the 2 boundaries of each range partition. ' +
      'It has the same flags as `node src/bva.ts`.' +
      LIMITS,
    inputSchema: schema(SPEC_FLAGS),
  },
  {
    name: 'ep',
    description:
      'Equivalence partitioning: 1 representative value for each partition. ' +
      'It has the same flags as `node src/ep.ts`.' +
      LIMITS,
    inputSchema: schema(SPEC_FLAGS),
  },
  {
    name: 'pairwise',
    description:
      't-wise positive cases with rule outcomes, and 1 negative case for ' +
      'each invalid value. With `verify`, it audits a suite that exists. It ' +
      'has the same flags as `node src/pairwise.ts`. Reference spec: ' +
      `${REFERENCE_SPEC}.` +
      LIMITS +
      ' The limit is 1,000,000 tuples before exclusions. With ' +
      '`verify`, a suite with uncovered tuples is not an error, and the text ' +
      'starts with `uncovered (exit 1)`.',
    inputSchema: schema([
      ...SPEC_FLAGS,
      'bva',
      'ep',
      'verify',
      'strength',
      'debug',
    ]),
  },
  {
    name: 'qa_workflow',
    description:
      'Read the entry without arguments. For reviews send step=start, then step, token and data for each next step. Mode and section only read references.',
    inputSchema: {
      type: 'object',
      properties: {
        step: {
          type: 'string',
          description: 'Use start or the exact returned next step.',
        },
        token: {
          type: 'string',
          description: 'Single-use token from the last successful step.',
        },
        data: {
          type: 'object',
          description: 'Supply the requested evidence for this step only.',
        },
        mode: {
          type: 'string',
          enum: guideModes,
          description:
            'Defaults to auto for guide reads. Omit for review steps.',
        },
        section: {
          type: 'string',
          enum: sectionNames,
          description: 'Read one reference. Omit mode when using section.',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'qa_check',
    description:
      'Generate cases and compare observed outputs, or audit existing test cases with verify. ' +
      'Read the findings first. No files or workspace are required. ' +
      `The limit is ${TIMEOUT_MS / 1000} s. If the report exceeds ${MAX_RESPONSE_CHARS} characters, the tool returns counts with bounded examples. Use CLI check for the full report.`,
    inputSchema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: 'The inline spec object with a fields array.',
          required: ['fields'],
          properties: {
            fields: {type: 'array', items: {type: 'object'}},
            rules: {type: 'array', items: {type: 'object'}},
            exclude: {type: 'array', items: {type: 'object'}},
            strength: {type: 'integer', minimum: 1},
          },
          additionalProperties: false,
        },
        verify: {
          type: 'array',
          description:
            'Audit mapped positive cases with original IDs and optional assertions. Omit actual. No cases are generated.',
          items: {
            type: 'object',
            required: ['id', 'input'],
            properties: {
              id: {type: 'string', minLength: 1},
              input: {
                type: 'object',
                additionalProperties: {
                  type: ['string', 'number', 'boolean', 'null'],
                },
              },
              expected: {type: ['string', 'number', 'boolean', 'null']},
            },
            additionalProperties: false,
          },
        },
        revision: {
          type: 'string',
          description:
            'Optional version of the system under test during generation and comparison.',
        },
        suiteId: {
          type: 'string',
          description:
            'Return the original suiteId when comparing observations. A changed spec or revision invalidates it.',
        },
        actual: {
          type: 'object',
          description:
            'Observed outputs by case ID, such as {"TC-001":"valid"}.',
          additionalProperties: {type: ['string', 'number', 'boolean', 'null']},
        },
      },
      required: ['spec'],
      additionalProperties: false,
    },
  },
  {
    name: 'qa_plan',
    description:
      'Rank claims by risk, match authorized host capabilities, track checks and challenge evidence. Read qa_workflow section plan for the format. No tool execution.',
    inputSchema: {
      type: 'object',
      properties: {
        revision: {type: 'string'},
        claims: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['id', 'source', 'statement', 'confidence', 'risk'],
            properties: {
              id: {type: 'string'},
              source: {type: 'string'},
              statement: {type: 'string'},
              confidence: {
                enum: ['confirmed', 'assumed', 'unknown', 'conflicting'],
              },
              risk: {enum: ['high', 'medium', 'low']},
              dependsOn: {type: 'array', items: {type: 'string'}},
              checks: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'technique', 'need'],
                  properties: {
                    id: {type: 'string'},
                    technique: {type: 'string'},
                    need: {type: 'string'},
                    input: {
                      type: 'string',
                      description:
                        'Stable input, preconditions or external case fingerprint.',
                    },
                    expected: {type: ['string', 'number', 'boolean', 'null']},
                    assertion: {type: ['string', 'number', 'boolean', 'null']},
                  },
                  additionalProperties: false,
                },
              },
            },
            additionalProperties: false,
          },
        },
        capabilities: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'provides', 'authorized', 'readOnly'],
          },
        },
        results: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'key', 'actual', 'evidence'],
          },
        },
        challenges: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'key', 'mode', 'outcome', 'evidence'],
          },
        },
        previous: {
          type: 'array',
          items: {type: 'object', required: ['id', 'fingerprint']},
        },
      },
      required: ['revision', 'claims'],
      additionalProperties: false,
    },
  },
];
