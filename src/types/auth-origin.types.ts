import type { fetchAPI } from '../lib/fetch.js';
import type { assertGlobalRulesAck } from '../lib/required-knowledge.js';

export interface AuthOriginInput {
  origin: string;
  reenable?: boolean;
  globalRulesAckKey?: string;
}

export interface AuthOriginToolDependencies {
  fetchApi?: typeof fetchAPI;
  assertGlobalRulesAck?: typeof assertGlobalRulesAck;
}
