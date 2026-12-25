/**
 * ESM face of the one configuration module.
 *
 * The implementation lives in sierra-config.cjs so that the .mjs scripts and the
 * CommonJS workflows share exactly one resolver — a second implementation is a
 * second place to change, which is the problem this module exists to remove.
 *
 *   import { MASTER } from '../../config/sierra-config.mjs';
 *   MASTER.workbookId / MASTER.tabGid / MASTER.tabName / MASTER.gvizUrl
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const impl = require('./sierra-config.cjs');

export const MASTER = impl.MASTER;
export const view = impl.view;
export const ownerLane = impl.ownerLane;
export const supabase = impl.supabase;
export const describe = impl.describe;
export const config = impl.config;
export const configPath = impl.configPath;

export default impl;
