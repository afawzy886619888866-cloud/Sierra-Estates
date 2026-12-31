/**
 * The section registry.
 *
 * ADDING A SECTION: create a file in this directory that default-exports
 *   { id, title, needs: [table, ...], async run(ctx) => result }
 * and add it to SECTIONS below. Nothing else changes — the runner discovers
 * metrics, tables and notes from the result and the snapshot stores every
 * numeric metric automatically. See ops/brain/README.md for the result shape and
 * the one rule a section must obey: a number is printed only with its source.
 */

import ledger from './ledger.mjs';
import ownerOutreach from './owner-outreach.mjs';
import clientDemand from './client-demand.mjs';
import inventory from './inventory.mjs';
import adverts from './adverts.mjs';
import research from './research.mjs';
import fleetQueue from './fleet-queue.mjs';

// The ledger is first: the owner reads the rows before the aggregates.
// Research is last: it is what the idle budget found (R16), read after the
// numbers that say where the gaps are.
// The fleet queue sits before research: whether anything is pulling is the
// number that explains why the rest of the report looks the way it does.
export const SECTIONS = [ledger, ownerOutreach, clientDemand, inventory, adverts, fleetQueue, research];

export default SECTIONS;
