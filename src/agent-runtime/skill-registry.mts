import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { BuiltinAgentSkillSummary } from '../shared/agent-runtime.js';

export type LoadedBuiltinSkill = BuiltinAgentSkillSummary & {
  content: string;
  directory: string;
};

function parseFrontmatter(content: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(content.replace(/\r\n?/g, '\n'));
  const fields: Record<string, string> = {};
  for (const line of match?.[1].split('\n') || []) {
    const entry = /^([a-z_]+):\s*(.+)$/.exec(line);
    if (entry) fields[entry[1]!] = entry[2]!.trim().replace(/^['"]|['"]$/g, '');
  }
  return fields;
}

function assertValidSkillId(id: string): string {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(id)) throw new Error(`Invalid skill id: ${id}`);
  return id;
}

export class BuiltinSkillRegistry {
  private readonly root: string;

  constructor(dataPath: string) {
    this.root = join(dataPath, 'skills');
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  async list(): Promise<LoadedBuiltinSkill[]> {
    await mkdir(this.root, { recursive: true });
    const entries = await readdir(this.root, { withFileTypes: true });
    const skills: LoadedBuiltinSkill[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (!/^[a-z][a-z0-9-]{1,63}$/.test(entry.name)) continue;
      const directory = join(this.root, entry.name);
      const content = await readFile(join(directory, 'SKILL.md'), 'utf8').catch(() => '');
      if (!content) continue;
      const fields = parseFrontmatter(content);
      skills.push({
        id: entry.name,
        name: fields.name || entry.name,
        description: fields.description || '',
        content,
        directory,
      });
    }
    return skills.sort((a, b) => a.id.localeCompare(b.id));
  }

  async summaries(): Promise<BuiltinAgentSkillSummary[]> {
    const all = await this.list();
    return all.map(({ id, name, description }) => ({ id, name, description }));
  }

  async selectByIds(ids: string[]): Promise<LoadedBuiltinSkill[]> {
    if (!ids.length) return [];
    const byId = new Map((await this.list()).map((item) => [item.id, item]));
    const selected: LoadedBuiltinSkill[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const skill = byId.get(id);
      if (!skill) missing.push(id);
      else selected.push(skill);
    }
    if (missing.length) throw new Error(`Selected Skill is not installed: ${missing.join(', ')}`);
    return selected;
  }

  async loadFromPaths(paths: string[]): Promise<LoadedBuiltinSkill[]> {
    if (!paths.length) return [];
    const loaded: LoadedBuiltinSkill[] = [];
    for (const filePath of paths) {
      if (!isAbsolute(filePath) || basename(filePath) !== 'SKILL.md') {
        throw new Error(`Invalid plugin skill path: ${filePath}`);
      }
      const content = await readFile(filePath, 'utf8');
      const fields = parseFrontmatter(content);
      const directory = dirname(filePath);
      const fallbackId = basename(directory);
      loaded.push({
        id: fields.name || fallbackId,
        name: fields.name || fallbackId,
        description: fields.description || '',
        content,
        directory,
      });
    }
    return loaded;
  }

  async remove(id: string): Promise<void> {
    await rm(join(this.root, assertValidSkillId(id)), { recursive: true, force: true });
  }
}
