import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { registerTestTsLoader } from './setup-ts-loader.mjs';

registerTestTsLoader();

const {
  inferMimeFromFilename,
  matchesAccept,
  getMatchingFileData,
} = await import('../src/lib/file-matching.ts');

describe('file matching utilities', () => {
  it('infers MIME types from common image extensions', () => {
    assert.equal(inferMimeFromFilename('photo.PNG'), 'image/png');
    assert.equal(inferMimeFromFilename('photo.jpeg'), 'image/jpeg');
    assert.equal(inferMimeFromFilename('vector.svg'), 'image/svg+xml');
    assert.equal(inferMimeFromFilename('document.pdf'), '');
  });

  it('matches image/* against MIME types and empty-MIME image filenames', () => {
    assert.equal(matchesAccept('image/webp', 'pic.webp', 'image/*'), true);
    assert.equal(matchesAccept('', 'pic.avif', 'image/*'), true);
    assert.equal(matchesAccept('text/plain', 'notes.txt', 'image/*'), false);
    assert.equal(matchesAccept('', 'archive.zip', 'image/*'), false);
    assert.equal(matchesAccept('application/pdf', 'doc.pdf', ''), true);
  });

  it('extracts matching and rejected files from DataTransfer items and files fallback', () => {
    const pngFile = { name: 'a.png', type: 'image/png' };
    const emptyMimeWebp = { name: 'b.webp', type: '' };
    const txtFile = { name: 'notes.txt', type: 'text/plain' };

    // Matches via item with empty item.type by inspecting File name extension.
    const dt1 = {
      items: [{ kind: 'file', type: '', getAsFile: () => emptyMimeWebp }],
      files: [],
    };
    assert.equal(getMatchingFileData(dt1, 'image/*').file, emptyMimeWebp);

    // Falls back to DataTransfer.files when items is empty.
    const dt2 = {
      items: [],
      files: [pngFile],
    };
    assert.equal(getMatchingFileData(dt2, 'image/*').file, pngFile);

    // Reports rejectedFile when non-image is provided.
    const dt3 = {
      items: [{ kind: 'file', type: 'text/plain', getAsFile: () => txtFile }],
      files: [txtFile],
    };
    assert.equal(getMatchingFileData(dt3, 'image/*').file, undefined);
    assert.equal(getMatchingFileData(dt3, 'image/*').rejectedFile, txtFile);

    // Handles null/undefined DataTransfer safely.
    assert.deepEqual(getMatchingFileData(null, 'image/*'), {});
  });
});
