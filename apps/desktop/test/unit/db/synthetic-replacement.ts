// Isolated node:test processes only. No application flag enables replacement.
import { mock } from 'node:test';
import { replacementPolicy } from '../../../src/host/company-ownership.ts';

mock.method(replacementPolicy, 'verified', () => true);
