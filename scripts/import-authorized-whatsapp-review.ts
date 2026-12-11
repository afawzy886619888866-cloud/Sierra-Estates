#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';
import {
  getDefaultStateDirectory,
  importAuthorizedExport,
} from './lib/authorized-whatsapp-review';

interface CliOptions {
  inputPath: string;
  outputPath: string;
  authorized: boolean;
  help: boolean;
}

export function parseArgs(args: string[]): CliOptions {
  const result: Partial<CliOptions> = { authorized: false, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--authorized-export') {
      result.authorized = true;
    } else if (arg === '--file' || arg === '--out') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a path.`);
      if (arg === '--file') result.inputPath = value;
      else result.outputPath = value;
      index += 1;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (result.help) {
    return {
      inputPath: '',
      outputPath: '',
      authorized: false,
      help: true,
    };
  }
  if (!result.authorized) throw new Error('The --authorized-export flag is required.');
  if (!result.inputPath || !result.outputPath) throw new Error('Both --file and --out are required.');
  return result as CliOptions;
}

function printHelp(): void {
  console.log([
    'Local-only WhatsApp text-export review importer',
    '',
    'Usage:',
    '  pnpm exec tsx scripts/import-authorized-whatsapp-review.ts --authorized-export --file <export.txt> --out <review.jsonl>',
    '',
    'The authorization flag attests that you may process the selected export locally.',
    'It does not establish consent for outreach or verify property claims.',
    'No Drive, phone, network, Supabase, RAG, or messaging access is performed.',
    'Raw message text, sender names, and phone numbers are not written to output.',
    `The pseudonym key and opt-out ledger stay under: ${getDefaultStateDirectory()}`,
    'Existing output files are never overwritten.',
  ].join('\n'));
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const result = importAuthorizedExport(options);
  console.log(
    `Created local review file: ${result.outputPath} ` +
    `(${result.candidates} property candidates, ${result.optOutSignals} opt-out signals).`,
  );
  console.log('All records remain unverified and require human review; no outreach is enabled.');
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) {
  main().catch((error: unknown) => {
    console.error(`Import failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  });
}
