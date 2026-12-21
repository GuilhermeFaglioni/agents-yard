import { describe, expect, it } from 'bun:test';
import { deflateRawSync } from 'node:zlib';
import { importSkillDirectory, importSkillZip } from './import';

function zip(
  entries: { name: string; data: string; mode?: number; deflate?: boolean }[],
) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const expanded = Buffer.from(entry.data);
    const data = entry.deflate ? deflateRawSync(expanded) : expanded;
    let crc = 0xffffffff;
    for (const byte of expanded) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(0, 6);
    header.writeUInt16LE(entry.deflate ? 8 : 0, 8);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(expanded.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(0x0314, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(entry.deflate ? 8 : 0, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(expanded.length, 24);
    c.writeUInt32LE(crc, 16);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += header.length + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}
const skill =
  '---\nname: review\ndescription: Review code\n---\n# Instructions';

describe('safe skill ZIP import', () => {
  it('reads SKILL.md and permitted regular text files', () => {
    expect(
      importSkillZip(
        zip([
          { name: 'SKILL.md', data: skill },
          { name: 'refs/guide.md', data: 'guide' },
        ]),
      ),
    ).toMatchObject({
      name: 'review',
      whenToUse: 'Review code',
      instructionsMarkdown: '# Instructions',
      files: [{ path: 'refs/guide.md', content: 'guide' }],
    });
  });
  it('imports directory uploads with the same path, type and content limits', () => {
    expect(
      importSkillDirectory([
        { path: 'SKILL.md', content: new TextEncoder().encode(skill) },
        { path: 'refs/guide.md', content: new TextEncoder().encode('guide') },
      ]),
    ).toMatchObject({
      name: 'review',
      files: [{ path: 'refs/guide.md', content: 'guide' }],
    });
    expect(() =>
      importSkillDirectory([
        { path: 'SKILL.md', content: new TextEncoder().encode(skill) },
        { path: '../escape.txt', content: new Uint8Array([1]) },
      ]),
    ).toThrow();
  });
  it.each(['../escape.md', '/absolute.md', 'C:/drive.md'])(
    'rejects unsafe path %s',
    (name) => {
      expect(() =>
        importSkillZip(
          zip([
            { name: 'SKILL.md', data: skill },
            { name, data: 'x' },
          ]),
        ),
      ).toThrow();
    },
  );
  it('rejects symlinks, duplicate normalized paths and missing/invalid SKILL.md', () => {
    expect(() =>
      importSkillZip(
        zip([
          { name: 'SKILL.md', data: skill, mode: 0o120777 },
          { name: 'target', data: 'x' },
        ]),
      ),
    ).toThrow();
    expect(() =>
      importSkillZip(
        zip([
          { name: 'SKILL.md', data: skill },
          { name: 'A.md', data: 'a' },
          { name: 'a.MD', data: 'b' },
        ]),
      ),
    ).toThrow();
    expect(() =>
      importSkillZip(zip([{ name: 'other.md', data: 'x' }])),
    ).toThrow();
    expect(() =>
      importSkillZip(zip([{ name: 'SKILL.md', data: 'no frontmatter' }])),
    ).toThrow();
  });

  it('passo 9 03: imports an empty deflated attachment', () => {
    expect(() =>
      importSkillZip(
        zip([
          { name: 'SKILL.md', data: skill },
          { name: 'refs/empty.txt', data: '', deflate: true },
        ]),
      ),
    ).not.toThrow();
  });

  it('passo 9 03: rejects ZIP expansion ratios, oversized entries, and excess entries', () => {
    expect(() =>
      importSkillZip(
        zip([
          { name: 'SKILL.md', data: skill },
          {
            name: 'refs/compressed.txt',
            data: 'x'.repeat(4096),
            deflate: true,
          },
        ]),
      ),
    ).toThrow(/ratio/i);
    expect(() =>
      importSkillZip(
        zip([
          { name: 'SKILL.md', data: skill },
          { name: 'refs/large.txt', data: 'x'.repeat(256 * 1024 + 1) },
        ]),
      ),
    ).toThrow(/size/i);
    expect(() =>
      importSkillZip(
        zip([
          { name: 'SKILL.md', data: skill },
          ...Array.from({ length: 100 }, (_, index) => ({
            name: `refs/${index}.txt`,
            data: 'x',
          })),
        ]),
      ),
    ).toThrow(/entry count/i);
  });
});
