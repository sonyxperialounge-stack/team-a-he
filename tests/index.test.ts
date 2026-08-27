import { VERSION, SPEC_REV } from '../src/index';
import * as Index from '../src/index';

test('entrypoint exports VERSION and SPEC_REV per 02 §1', () => {
  expect(VERSION).toBe('1.0.0');
  expect(SPEC_REV).toBe('2.0.1');
});

test('entrypoint re-exports core modules', () => {
  expect(Index.TaskStateMachine).toBeDefined();
  expect(Index.PolicyEngine).toBeDefined();
  expect(Index.DatabaseManager).toBeDefined();
  expect(Index.FakeAdapter).toBeDefined();
});
