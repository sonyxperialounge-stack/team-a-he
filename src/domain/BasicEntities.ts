export interface Entity {
  id: string;
  schema_version: string; // 11 §7: "1.0.0" string (Wave2 F-010 fix — was number)
}

export type EntityId = string;

export interface Project extends Entity {
  id: `proj_${string}`;
  name: string;
  repoRoot: string;
}

export interface Team extends Entity {
  id: `team_${string}`;
  projectId: string;
}

export type TeammateHealth = 
  | 'READY' 
  | 'BUSY' 
  | 'DEGRADED' 
  | 'QUOTA_LIMITED' 
  | 'AUTH_FAILED' 
  | 'OFFLINE' 
  | 'DISABLED' 
  | 'UNKNOWN';

export interface CapabilityProfile {
  name: string;
  description: string;
}

export interface Teammate extends Entity {
  id: `tmate_${string}`;
  name: string;
  capabilities: CapabilityProfile[];
  health: TeammateHealth;
  // Wave3: optional fields for mention resolution per 04 §5
  alias?: string;
  aliases?: string[];
  model?: string;
  roleHint?: string;
}

export type RoomStatus = 'active' | 'archived';

export interface Room extends Entity {
  id: `room_${string}`;
  projectId: string;
  status: RoomStatus;
}
