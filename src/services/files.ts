import { getRepo } from '../data';
import { AppError, fromBase64, nowIso, sha256Hex, toBase64, uuid } from '../lib/util';
import { COLLECTIONS, type SessionUser } from './types';

/**
 * File store kept entirely in Firestore (no Firebase Storage, so it works on
 * the free Spark plan). A file is split into chunk documents written first,
 * followed by one file record; the SHA-256 checksum is verified on every read.
 * CSV text is stored as UTF-8 strings, PDF bytes as base64.
 */

/** Characters per chunk: at most ~900 KB as UTF-8, under Firestore's 1 MiB document limit. */
export const FILE_CHUNK_CHARS = 300_000;

export type StoredFileKind = 'csv' | 'pdf';

export interface StoredFileDoc {
  id: string;
  assessmentId: string;
  kind: StoredFileKind;
  fileName: string;
  contentType: string;
  encoding: 'utf8' | 'base64';
  size: number;
  sha256: string;
  chunkCount: number;
  createdAt: string;
  createdBy: string;
  createdByName: string;
}

interface ChunkDoc {
  id: string;
  fileId: string;
  index: number;
  data: string;
}

/** Split text into chunks without separating a UTF-16 surrogate pair. */
function chunkText(text: string, size: number): string[] {
  if (!text.length) return [''];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && end - start > 1 && code >= 0xd800 && code <= 0xdbff) end -= 1;
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

const chunkId = (fileId: string, index: number) => `${fileId}__${String(index).padStart(4, '0')}`;

export async function saveFile(
  user: SessionUser,
  input: { assessmentId: string; kind: StoredFileKind; fileName: string; contentType: string; content: string | Uint8Array },
  opts: { chunkChars?: number } = {},
): Promise<StoredFileDoc> {
  const isText = typeof input.content === 'string';
  const bytes = isText ? new TextEncoder().encode(input.content as string) : (input.content as Uint8Array);
  const encoded = isText ? (input.content as string) : toBase64(bytes);
  const id = `file_${uuid()}`;
  const parts = chunkText(encoded, opts.chunkChars ?? FILE_CHUNK_CHARS);
  const chunks: ChunkDoc[] = parts.map((data, index) => ({ id: chunkId(id, index), fileId: id, index, data }));
  const file: StoredFileDoc = {
    id,
    assessmentId: input.assessmentId,
    kind: input.kind,
    fileName: input.fileName,
    contentType: input.contentType,
    encoding: isText ? 'utf8' : 'base64',
    size: bytes.length,
    sha256: await sha256Hex(bytes),
    chunkCount: chunks.length,
    createdAt: nowIso(),
    createdBy: user.id,
    createdByName: user.name,
  };
  const repo = getRepo();
  await repo.setMany(
    COLLECTIONS.storedFileChunks,
    chunks.map((c) => ({ id: c.id, data: c })),
  );
  await repo.insert(COLLECTIONS.storedFiles, id, file);
  return file;
}

export async function loadFile(fileId: string): Promise<{ file: StoredFileDoc; blob: Blob }> {
  const repo = getRepo();
  const file = await repo.get<StoredFileDoc>(COLLECTIONS.storedFiles, fileId);
  if (!file) throw new AppError('The stored file was not found.');
  const chunks = (await repo.whereEq<ChunkDoc>(COLLECTIONS.storedFileChunks, [['fileId', fileId]])).sort((a, b) => a.index - b.index);
  if (chunks.length !== file.chunkCount || chunks.some((c, i) => c.index !== i)) {
    throw new AppError(`The stored file ${file.fileName} is incomplete (${chunks.length} of ${file.chunkCount} parts found).`);
  }
  const encoded = chunks.map((c) => c.data).join('');
  const bytes = file.encoding === 'utf8' ? new TextEncoder().encode(encoded) : fromBase64(encoded);
  if ((await sha256Hex(bytes)) !== file.sha256) {
    throw new AppError(`The stored file ${file.fileName} could not be verified: integrity check failed (SHA-256 mismatch).`);
  }
  return { file, blob: new Blob([bytes as BlobPart], { type: file.contentType }) };
}
