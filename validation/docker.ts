import { execFileSync } from 'node:child_process';

export const IMAGE = 'nginx:1.30.9-alpine';

export const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function removeContainer(name: string) {
  try {
    docker('rm', '-f', name);
  } catch {
    // It was never created.
  }
}
