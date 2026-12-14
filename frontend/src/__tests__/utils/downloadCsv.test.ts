import { downloadCsv } from '@/utils/downloadCsv';
import { parseCsvRows } from '@/utils/csvParse';

const bytesOf = (blob: Blob) =>
  new Promise<Uint8Array>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });

describe('downloadCsv', () => {
  const { createObjectURL, revokeObjectURL } = URL;
  let saved: Blob[];
  let names: string[];

  beforeEach(() => {
    saved = [];
    names = [];
    URL.createObjectURL = jest.fn((b: Blob) => { saved.push(b); return 'blob:x'; });
    URL.revokeObjectURL = jest.fn();
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  it('saves the text under its name, starting with the BOM Excel needs', async () => {
    downloadCsv('Date,描述\n2026-10-01,午餐', 'tx.csv');

    expect(names).toEqual(['tx.csv']);
    const bytes = await bytesOf(saved[0]);
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(Buffer.from(bytes.slice(3)).toString('utf8')).toBe('Date,描述\n2026-10-01,午餐');
  });

  it('writes a file the importer reads back, BOM and all', async () => {
    downloadCsv('Date,描述\n2026-10-01,午餐', 'tx.csv');

    // Buffer keeps the BOM, so this is the raw file as an importer could see it.
    const text = Buffer.from(await bytesOf(saved[0])).toString('utf8');
    expect(parseCsvRows(text)).toEqual([['Date', '描述'], ['2026-10-01', '午餐']]);
  });

  it('cleans up the link and the object URL', () => {
    downloadCsv('a', 'a.csv');

    expect(document.querySelector('a[download]')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });
});
