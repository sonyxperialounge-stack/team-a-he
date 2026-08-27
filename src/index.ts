/**
 * Team-A HIGH-END — Real Entrypoint
 * Per 02-SYSTEM-ARCHITECTURE.md §1 and 13-BOOTSTRAP-PLATFORM-PATHS.md §1
 * One bootstrap artifact, not one monolithic file - this re-exports the modular core.
 */

export * from './domain/BasicEntities';
export * from './domain/Task';
export * from './domain/TaskStateMachine';
export * from './domain/Permissions';
export * from './domain/OtherEntities';
export * from './domain/Contract';
export * from './domain/Serialization';

export * from './adapters/TeamAAdapter';
export * from './adapters/FakeAdapter';
export * from './adapters/OpenCodeAdapter';
export * from './adapters/CLIAdapter';
export * from './adapters/APIAdapter';

export * from './engine/RoomEngine';
export * from './engine/TaskEngine';
export * from './engine/ContextBuilder';
export * from './engine/ReviewPipeline';
export * from './engine/RecoveryManager';

export * from './engine/workspace/WorkspaceManager';
export * from './engine/workspace/GitStrategy';
export * from './engine/workspace/SnapshotStrategy';

export * from './persistence/Database';
export * from './persistence/EventJournal';
export * from './persistence/IdempotencyManager';
export * from './persistence/LockManager';

export * from './security/PolicyEngine';
export * from './security/CommandGate';
export * from './security/PathGate';
export * from './security/SecretRedactor';

export * from './bootstrap/Environment';
export * from './cli/Doctor';
export * from './cli/Wizard';
export * from './export/ExportManager';
export * from './observability/Metrics';
export * from './engine/RoomRenderer';

export const VERSION = '1.0.0';
export const SPEC_REV = '2.0.1';
