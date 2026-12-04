// Loaded with `node --import` by frozen-fixture-clock.test.mjs and the weekly
// future-clock job: moves this process's wall clock to FAKE_NOW, keeping it
// ticking.

import vm from 'node:vm';
import { syncBuiltinESMExports } from 'node:module';

const target = Date.parse(process.env.FAKE_NOW);
if (!Number.isFinite(target)) throw new Error(`FAKE_NOW is not a date: ${process.env.FAKE_NOW}`);

const RealDate = Date;
const realNow = RealDate.now.bind(RealDate);
const offset = target - realNow();

const ShiftedDate = class ShiftedDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(realNow() + offset);
    else super(...args);
  }

  static now() {
    return realNow() + offset;
  }
};
globalThis.Date = ShiftedDate;

// A vm context has its own built-in Date on the real clock, so a harness that
// runs an app in one (Trip Planner, Mario Kart, Football H2H...) saw the real
// date while its test computed times on the shifted one, and failed on a
// split no real run has (2026-12-04). Every context gets the shifted Date
// unless the sandbox brings its own.
const createContext = vm.createContext;
vm.createContext = function shiftedCreateContext(sandbox = {}, ...rest) {
  if (sandbox && typeof sandbox === 'object' && !Object.prototype.hasOwnProperty.call(sandbox, 'Date')) sandbox.Date = ShiftedDate;
  return createContext.call(this, sandbox, ...rest);
};
syncBuiltinESMExports();
