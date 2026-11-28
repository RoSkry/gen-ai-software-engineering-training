import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, toCsvCell } from '../../src/utils/csv.js';

describe('csv: escaping (RFC 4180)', () => {
  it('plain values are unchanged', () => {
    assert.equal(toCsvCell('ACC-12345'), 'ACC-12345');
    assert.equal(toCsvCell(100), '100');
    assert.equal(toCsvCell('2024-01-31T10:00:00.000Z'), '2024-01-31T10:00:00.000Z');
  });

  it('null/undefined → empty cell', () => {
    assert.equal(toCsvCell(null), '');
    assert.equal(toCsvCell(undefined), '');
  });

  it('comma, quote and newlines force quoting; quotes are doubled', () => {
    assert.equal(toCsvCell('a,b'), '"a,b"');
    assert.equal(toCsvCell('say "hi"'), '"say ""hi"""');
    assert.equal(toCsvCell('line1\nline2'), '"line1\nline2"');
    assert.equal(toCsvCell('line1\r\nline2'), '"line1\r\nline2"');
  });
});

describe('csv: formula injection guard', () => {
  it('cells starting with = + - @ tab or CR get a leading single quote', () => {
    assert.equal(toCsvCell('=1+1'), "'=1+1");
    assert.equal(toCsvCell('+1'), "'+1");
    assert.equal(toCsvCell('-1'), "'-1");
    assert.equal(toCsvCell('@SUM(A1:A9)'), "'@SUM(A1:A9)");
    assert.equal(toCsvCell('\t=1'), "'\t=1");
  });

  it('guard first, then escape: the quote prefix ends up inside the quoted cell', () => {
    assert.equal(
      toCsvCell('=HYPERLINK("http://evil.example","Click")'),
      `"'=HYPERLINK(""http://evil.example"",""Click"")"`,
    );
  });

  it('trigger characters in the middle are harmless and left alone', () => {
    assert.equal(toCsvCell('ACC-12345'), 'ACC-12345');
    assert.equal(toCsvCell('a=b'), 'a=b');
  });
});

describe('csv: toCsv', () => {
  it('header + rows, CRLF line endings, trailing CRLF', () => {
    const csv = toCsv(['a', 'b'], [{ a: 1, b: 'x,y' }, { a: null, b: '=2' }]);
    assert.equal(csv, 'a,b\r\n1,"x,y"\r\n,\'=2\r\n');
  });

  it('no rows → header only', () => {
    assert.equal(toCsv(['a', 'b'], []), 'a,b\r\n');
  });
});
