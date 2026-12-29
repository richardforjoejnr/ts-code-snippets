#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { COMMANDS, type Flags } from './commands.mts';
import { SandboxError } from './errors.mts';
import { loadRegistry } from './registry.mts';

function help(): string {
  const lines = Object.values(COMMANDS).map(({ usage, summary }) => `  ${usage}\n      ${summary}`);
  return `Usage: sandbox <command> [--json]\n\n${lines.join('\n')}`;
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false },
        yes: { type: 'boolean', default: false },
        alloc: { type: 'boolean', default: false },
        build: { type: 'boolean', default: false },
        recreate: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        dev: { type: 'string', multiple: true, default: [] },
        ref: { type: 'string', multiple: true, default: [] },
        config: { type: 'string' },
      },
    });
  } catch (error) {
    throw new SandboxError('BadUsage', error instanceof Error ? error.message : String(error));
  }
}

async function main(argv: string[]) {
  const { values, positionals } = parse(argv);
  const [name, ...args] = positionals;
  if (values.help || !name) return console.log(help());

  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) throw new SandboxError('BadUsage', `Unknown command "${name}"`, 'Run "sandbox --help" for the list.');

  const flags: Flags = { ...values, config: values.config, dev: values.dev.flatMap((value) => value.split(',')).filter(Boolean) };
  const { text, data } = await command.run({ registry: loadRegistry(), args, flags });
  console.log(flags.json ? JSON.stringify(data) : text);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  // An unexpected error is a bug, so keep its stack trace.
  if (!(error instanceof SandboxError)) throw error;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ error: error.tag, message: error.message, hint: error.hint }));
  } else {
    console.error(`Error: ${error.message}${error.hint ? `\n${error.hint}` : ''}`);
  }
  process.exitCode = error.exitCode;
}
