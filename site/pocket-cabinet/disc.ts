import { CartridgeError } from './cartridge';

const sectorSize = 2048;
const maxDirectorySize = 1024 * 1024;
const maxArchiveSize = 32 * 1024 * 1024;
const decoder = new TextDecoder();

// ISO 9660 can sit in cooked DVD sectors or in framed CD sectors. Probe the
// primary volume descriptor by content, including padded images.
const geometries = [
    { stride: 2048, dataOffset: 0 },
    { stride: 2352, dataOffset: 16 },
    { stride: 2352, dataOffset: 24 },
    { stride: 2448, dataOffset: 16 },
    { stride: 2448, dataOffset: 24 },
    { stride: 2448, dataOffset: 0 },
    { stride: 2336, dataOffset: 8 },
    { stride: 2336, dataOffset: 0 },
];

type Entry = { block: number; size: number; directory: boolean };

function damaged(): never {
    throw new CartridgeError('damaged');
}

function entryAt(data: DataView, offset: number): Entry {
    return {
        block: data.getUint32(offset + 2, true),
        size: data.getUint32(offset + 10, true),
        directory: (data.getUint8(offset + 25) & 2) === 2,
    };
}

async function volume(image: Blob) {
    for (const { stride, dataOffset } of geometries) {
        const start = 16 * stride + dataOffset;
        if (start + sectorSize > image.size) continue;
        const buffer = await image.slice(start, start + sectorSize).arrayBuffer();
        const header = new DataView(buffer);
        if (header.getUint8(0) !== 1 || header.getUint8(6) !== 1 ||
            decoder.decode(new Uint8Array(buffer, 1, 5)) !== 'CD001' ||
            header.getUint16(128, true) !== sectorSize) continue;
        const blocks = header.getUint32(80, true);
        if (blocks <= 16 || blocks * stride > image.size) continue;
        return { stride, dataOffset, blocks, root: entryAt(header, 156) };
    }
    throw new CartridgeError('unsupported');
}

export async function openJakDisc(image: Blob) {
    const { stride, dataOffset, blocks, root } = await volume(image);

    async function read(entry: Entry, limit: number) {
        const sectors = Math.ceil(entry.size / sectorSize);
        if (entry.size <= 0 || entry.size > limit || entry.block >= blocks || sectors > blocks - entry.block) damaged();
        const start = entry.block * stride + dataOffset;
        const length = (sectors - 1) * stride + Math.min(sectorSize, entry.size - (sectors - 1) * sectorSize);
        const source = new Uint8Array(await image.slice(start, start + length).arrayBuffer());
        if (source.length !== length) damaged();
        if (stride === sectorSize) return source;
        const data = new Uint8Array(entry.size);
        for (let block = 0; block < sectors; block++) {
            const count = Math.min(sectorSize, data.length - block * sectorSize);
            data.set(source.subarray(block * stride, block * stride + count), block * sectorSize);
        }
        return data;
    }

    async function directory(entry: Entry) {
        if (!entry.directory) damaged();
        const bytes = await read(entry, maxDirectorySize);
        const table = new DataView(bytes.buffer);
        const entries = new Map<string, Entry>();
        for (let cursor = 0; cursor < bytes.length;) {
            const length = bytes[cursor];
            if (!length) {
                cursor += sectorSize - cursor % sectorSize;
                continue;
            }
            if (length < 34 || cursor + length > bytes.length || cursor % sectorSize + length > sectorSize) damaged();
            const nameLength = bytes[cursor + 32];
            if (!nameLength || 33 + nameLength > length) damaged();
            const name = decoder.decode(bytes.subarray(cursor + 33, cursor + 33 + nameLength)).replace(/;\d+$/, '');
            entries.set(name, entryAt(table, cursor));
            cursor += length;
        }
        return entries;
    }

    const files = await directory(root);
    const config = files.get('SYSTEM.CNF');
    if (!config || config.directory) throw new CartridgeError('unsupported');
    const boot = decoder.decode(await read(config, 4096));
    if (!/^\s*BOOT2\s*=\s*cdrom0:\\SCUS_971\.24;1\s*$/im.test(boot) || !files.has('SCUS_971.24')) {
        throw new CartridgeError('unsupported');
    }

    const archives = new Map<string, Entry>();
    for (const [folder, names] of [
        ['CGO', ['ART.CGO']],
        ['DGO', ['TIT.DGO', 'INT.DGO']],
        ['STR', ['NDINTRO.STR', 'SIHISB.STR', 'EVMEND.STR']],
    ] as const) {
        const dir = files.get(folder);
        if (!dir) damaged();
        const entries = await directory(dir);
        for (const name of names) {
            const entry = entries.get(name);
            if (!entry || entry.directory) damaged();
            archives.set(`${folder}/${name}`, entry);
        }
    }

    return async (path: string) => {
        const entry = archives.get(path);
        if (!entry) damaged();
        return read(entry, maxArchiveSize);
    };
}
