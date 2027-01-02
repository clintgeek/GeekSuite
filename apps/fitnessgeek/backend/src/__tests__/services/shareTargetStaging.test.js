/**
 * The share route takes files from anyone. What waits in memory is bounded by
 * bytes, not only by how many files there are.
 */
import { describe, test, expect, beforeEach } from '@jest/globals';
import { stageFile, consumeStagedFile, MAX_STAGED_BYTES, __clearAllStagedForTests } from '../../services/shareTargetStaging.js';

const TEN_MB = 10 * 1024 * 1024;
const file = () => ({ buffer: Buffer.alloc(TEN_MB), mimeType: 'application/pdf', originalName: 'scan.pdf' });

describe('staged shares', () => {
  beforeEach(() => __clearAllStagedForTests());

  test('a fourth 10 MB file pushes the oldest out: never more than 30 MB waiting', () => {
    const ids = [file(), file(), file(), file()].map(stageFile);
    expect(MAX_STAGED_BYTES).toBe(3 * TEN_MB);
    expect(consumeStagedFile(ids[0])).toBeNull();
    expect(ids.slice(1).map((id) => consumeStagedFile(id)?.buffer.length)).toEqual([TEN_MB, TEN_MB, TEN_MB]);
  });

  test('one ordinary share is kept and handed over once', () => {
    const id = stageFile({ buffer: Buffer.from('abc'), mimeType: 'image/png', originalName: 'a.png' });
    expect(consumeStagedFile(id)?.buffer.toString()).toBe('abc');
    expect(consumeStagedFile(id)).toBeNull();
  });
});
