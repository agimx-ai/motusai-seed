import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BuiltinSkillRegistry } from './skill-registry.mjs';
import { skillCatalogForSeed, validatePluginSkillPaths } from './skill-sources.mjs';
import { createSkillResourceTool, createSkillsListTool, createSkillTools } from './skill-tools.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('skill sources and skill tools', () => {
  it('discovers installed and plugin skills in available_skills and reads them via read_skill_resource', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-skill-tools-'));
    tempDirs.push(root);
    const registry = new BuiltinSkillRegistry(join(root, 'agent'));
    await registry.initialize();

    await mkdir(join(registry.rootPath(), 'alpha-skill'), { recursive: true });
    await writeFile(
      join(registry.rootPath(), 'alpha-skill', 'SKILL.md'),
      '---\nname: alpha-skill\ndescription: Local alpha skill\n---\n\nAlpha instructions\n',
      'utf8',
    );

    const bundledDir = join(root, 'plugin', 'iq-protocol');
    await mkdir(join(bundledDir, 'references'), { recursive: true });
    const bundledSkill = join(bundledDir, 'SKILL.md');
    await writeFile(
      bundledSkill,
      '---\nname: iq-protocol\ndescription: IQ generator bundled skill\n---\n\nIQ body line 1\nIQ body line 2\n',
      'utf8',
    );

    const validated = await validatePluginSkillPaths([bundledSkill], 'com.motusai.seed.iq-protocol-generator');
    expect(validated).toHaveLength(1);

    const catalog = skillCatalogForSeed([registry.rootPath(), ...validated], root, join(root, 'pi-agent'));
    expect(catalog).toContain('<available_skills>');
    expect(catalog).toContain('alpha-skill');
    expect(catalog).toContain('iq-protocol');
    expect(catalog).toContain('Use read_skill_resource to load');

    const readTool = createSkillResourceTool(registry, validated);
    const listTool = createSkillsListTool(registry);

    const listed = await listTool.execute('l1', { query: 'alpha' }, undefined, undefined, undefined as never);
    expect(listed.details).toEqual({ count: 1 });

    const readRes = await readTool.execute('r1', { path: bundledSkill }, undefined, undefined, undefined as never);
    expect(readRes.details).toMatchObject({ path: bundledSkill, source: 'agent-skill' });
    expect(JSON.stringify(readRes.content)).toContain('IQ body line 1');

    await expect(
      readTool.execute('r2', { path: join(root, 'unknown.txt') }, undefined, undefined, undefined as never),
    ).rejects.toThrow(/not an available Skill resource/);
  });

  it('requires client approval for skills_install and skills_remove and triggers onChanged', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-skill-write-'));
    tempDirs.push(root);
    const registry = new BuiltinSkillRegistry(join(root, 'agent'));
    await registry.initialize();

    let changes = 0;
    let allow = true;
    const approvals: Array<{ capability: string; method: string; displayArguments?: Record<string, unknown> }> = [];
    const tools = createSkillTools(registry, {
      authorizationId: () => 'auth-1',
      approve: async (input) => {
        approvals.push({
          capability: input.capability,
          method: input.method,
          displayArguments: input.displayArguments,
        });
        if (!allow) throw new Error('User denied.');
        return {
          version: 1,
          capability: input.capability,
          method: input.method,
          approved: true,
          authorization_id: input.authorizationId,
          granted_at: new Date().toISOString(),
        } as never;
      },
      resolveAttachment: async () => undefined,
      onChanged: async () => {
        changes += 1;
      },
    });

    const installTool = tools.find((tool) => tool.name === 'skills_install')!;
    const removeTool = tools.find((tool) => tool.name === 'skills_remove')!;

    await installTool.execute(
      'i1',
      {
        source: {
          type: 'inline',
          id: 'team-helper',
          content: '---\nname: team-helper\ndescription: Helps the team\n---\n\nBody\n',
        },
      },
      undefined,
      undefined,
      undefined as never,
    );
    expect(changes).toBe(1);
    expect((await registry.summaries()).map((s) => s.id)).toEqual(['team-helper']);
    expect(approvals[0]).toMatchObject({ capability: 'agent_harness', method: 'skills.install' });

    allow = false;
    await expect(
      removeTool.execute('d1', { id: 'team-helper' }, undefined, undefined, undefined as never),
    ).rejects.toThrow('User denied.');
    expect((await registry.summaries()).map((s) => s.id)).toEqual(['team-helper']);

    allow = true;
    await removeTool.execute('d2', { id: 'team-helper' }, undefined, undefined, undefined as never);
    expect(changes).toBe(2);
    expect(await registry.summaries()).toEqual([]);
  });
});
