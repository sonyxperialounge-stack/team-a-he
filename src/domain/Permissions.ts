export type PermissionClass =
  | 'project_read'
  | 'project_write'
  | 'shell_safe'
  | 'shell_network'
  | 'git_local'
  | 'git_remote'
  | 'package_install'
  | 'external_network'
  | 'secret_reference'
  | 'destructive'
  | 'merge'
  | 'release_publish';

export type PermissionValue = 'allow' | 'ask' | 'deny' | 'policy' | 'task-workspace-only';

export type PermissionProfile = Record<PermissionClass, PermissionValue>;

export const Profiles: Record<string, PermissionProfile> = {
  coding: {
    project_read: 'allow',
    project_write: 'task-workspace-only',
    shell_safe: 'allow',
    shell_network: 'ask',
    git_local: 'allow',
    git_remote: 'ask',
    package_install: 'ask',
    external_network: 'policy',
    secret_reference: 'allow',
    destructive: 'deny',
    merge: 'deny',
    release_publish: 'deny',
  },
  'review-only': {
    project_read: 'allow',
    project_write: 'deny',
    shell_safe: 'ask',
    shell_network: 'deny',
    git_local: 'deny',
    git_remote: 'deny',
    package_install: 'deny',
    external_network: 'deny',
    secret_reference: 'deny',
    destructive: 'deny',
    merge: 'deny',
    release_publish: 'deny',
  },
  release: {
    project_read: 'allow',
    project_write: 'allow',
    shell_safe: 'allow',
    shell_network: 'allow',
    git_local: 'allow',
    git_remote: 'allow',
    package_install: 'allow',
    external_network: 'allow',
    secret_reference: 'allow',
    destructive: 'ask',
    merge: 'ask',
    release_publish: 'ask',
  },
};
