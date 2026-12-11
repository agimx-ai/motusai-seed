import { realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import { formatSkillsForPrompt, loadSkills } from '@earendil-works/pi-coding-agent';

/** Validate Skill paths supplied by either a provider capability or a connector session. */
export async function validatePluginSkillPaths(values: unknown, source: string): Promise<string[]> {
  if (!Array.isArray(values) || values.length > 32) {
    throw new Error(`${source} returned an invalid Agent Skill path list.`);
  }
  const paths: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string' || !isAbsolute(value) || basename(value) !== 'SKILL.md') {
      throw new Error(`${source} returned an invalid Agent Skill path.`);
    }
    const resolved = await realpath(value);
    if (!(await stat(resolved)).isFile()) {
      throw new Error(`Agent Skill path is not a file: ${resolved}`);
    }
    paths.push(resolved);
  }
  return [...new Set(paths)];
}

/** Pi owns Skill discovery and XML formatting; adapt its reader instruction to Seed's read_skill_resource tool. */
export function skillCatalogForSeed(skillPaths: string[], cwd: string, agentDir: string): string {
  const skills = loadSkills({ cwd, agentDir, skillPaths, includeDefaults: false }).skills;
  return formatSkillsForPrompt(skills).replace('Use the read tool to load', 'Use read_skill_resource to load');
}
