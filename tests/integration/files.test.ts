import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getRepo } from '../../src/data';
import { FILE_CHUNK_CHARS, loadFile, saveFile } from '../../src/services/files';
import { sha256Hex } from '../../src/lib/util';
import { freshRepo, makeUser } from '../helpers/scenario';

async function setup() {
  const repo = freshRepo();
  return { repo, analyst: await makeUser('analyst') };
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

describe('Firestore file store (no Firebase Storage)', () => {
  it('stores CSV text in Firestore chunks and restores it exactly', async () => {
    const { analyst } = await setup();
    const text = 'test_id,note\r\nT-1,"µg/mL ± 0.5"\r\nT-2,"Größe 😀 ok"\r\n';
    const file = await saveFile(analyst, { assessmentId: 'AMIE-1', kind: 'csv', fileName: 'cds.csv', contentType: 'text/csv', content: text }, { chunkChars: 7 });
    expect(file).toMatchObject({ assessmentId: 'AMIE-1', kind: 'csv', fileName: 'cds.csv', contentType: 'text/csv', encoding: 'utf8', createdBy: analyst.id });
    expect(file.size).toBe(new TextEncoder().encode(text).length);
    expect(file.sha256).toBe(await sha256Hex(text));
    const chunks = await getRepo().whereEq<{ index: number; data: string }>('storedFileChunks', [['fileId', file.id]]);
    expect(chunks).toHaveLength(file.chunkCount);
    expect(file.chunkCount).toBeGreaterThan(5);
    expect(chunks.every((c) => !/[\uD800-\uDBFF]$/.test(c.data))).toBe(true);
    const loaded = await loadFile(file.id);
    expect(await loaded.blob.text()).toBe(text);
    expect(loaded.blob.type).toBe('text/csv');
    expect(await getRepo().get('storedFiles', file.id)).toMatchObject({ id: file.id, chunkCount: file.chunkCount });
  });

  it('stores binary PDF bytes (base64) and restores them byte for byte', async () => {
    const { analyst } = await setup();
    const bytes = new Uint8Array(1000).map((_, i) => i % 256);
    const file = await saveFile(analyst, { assessmentId: 'AMIE-1', kind: 'pdf', fileName: 'r.pdf', contentType: 'application/pdf', content: bytes }, { chunkChars: 100 });
    expect(file).toMatchObject({ encoding: 'base64', size: 1000, chunkCount: 14 });
    expect(file.sha256).toBe(await sha256Hex(bytes));
    const loaded = await loadFile(file.id);
    expect(await bytesOf(loaded.blob)).toEqual(bytes);
    expect(loaded.blob.type).toBe('application/pdf');
  });

  it('stores an empty file', async () => {
    const { analyst } = await setup();
    const file = await saveFile(analyst, { assessmentId: 'A', kind: 'csv', fileName: 'empty.csv', contentType: 'text/csv', content: '' });
    expect(file.chunkCount).toBe(1);
    expect(await (await loadFile(file.id)).blob.text()).toBe('');
  });

  it('detects tampering, missing chunks and unknown files', async () => {
    const { analyst } = await setup();
    const file = await saveFile(analyst, { assessmentId: 'A', kind: 'csv', fileName: 'x.csv', contentType: 'text/csv', content: 'abcdefghij' }, { chunkChars: 4 });
    const chunkId = `${file.id}__0001`;
    await getRepo().set('storedFileChunks', chunkId, { id: chunkId, fileId: file.id, index: 1, data: 'XXXX' });
    await expect(loadFile(file.id)).rejects.toThrow(/integrity check failed/);
    const other = await saveFile(analyst, { assessmentId: 'A', kind: 'csv', fileName: 'y.csv', contentType: 'text/csv', content: 'abcdefghij' }, { chunkChars: 4 });
    const repo = getRepo();
    const spy = vi.spyOn(repo, 'whereEq').mockResolvedValueOnce([{ id: 'c', fileId: other.id, index: 0, data: 'abcd' }]);
    await expect(loadFile(other.id)).rejects.toThrow(/incomplete/);
    spy.mockRestore();
    await expect(loadFile('file_missing')).rejects.toThrow(/not found/);
  });

  it('writes all chunks before the file record, so a partial save is never listed as a file', async () => {
    const { repo, analyst } = await setup();
    const order: string[] = [];
    vi.spyOn(repo, 'setMany').mockImplementation(async (col) => void order.push(col));
    vi.spyOn(repo, 'insert').mockImplementation(async (col) => void order.push(col));
    await saveFile(analyst, { assessmentId: 'A', kind: 'csv', fileName: 'x.csv', contentType: 'text/csv', content: 'abc' });
    expect(order).toEqual(['storedFileChunks', 'storedFiles']);
  });

  it('keeps every chunk under the Firestore 1 MiB document limit', () => {
    expect(FILE_CHUNK_CHARS * 3 + 1024).toBeLessThan(1_048_576);
  });

  it('does not use Firebase Storage anywhere in the application', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(p);
      }
    };
    walk('src');
    const offenders = files.filter((f) => /firebase\/storage|getStorage|uploadBytes|putFile/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
