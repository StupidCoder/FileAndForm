import { DoubleSide, LoadingManager, MeshPhongMaterial, Texture, TextureLoader } from 'three';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';

const MAX_TEXTURE_EDGE = 4096;
const textureSlots = ['map', 'alphaMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'normalMap', 'specularMap'] as const;

function localName(reference: string) {
    let path = reference.trim().replace(/^["']|["']$/g, '');
    try { path = decodeURIComponent(path); } catch { /* A literal percent is valid in a filename. */ }
    return path.split(/[/\\]/).pop() || reference;
}

async function decodeTexture(file: File, signal: AbortSignal) {
    signal.throwIfAborted();
    const url = URL.createObjectURL(file);
    const image = new Image();
    const abort = () => image.removeAttribute('src');
    signal.addEventListener('abort', abort, { once: true });
    try {
        image.src = url;
        await image.decode();
        signal.throwIfAborted();
        const scale = MAX_TEXTURE_EDGE / Math.max(image.naturalWidth, image.naturalHeight);
        if (scale >= 1) return image;

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) throw Error();
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas;
    } finally {
        signal.removeEventListener('abort', abort);
        URL.revokeObjectURL(url);
    }
}

export async function readOBJMaterials(libraries: string[], files: File[], signal: AbortSignal) {
    const byName = new Map(files.map(file => [file.name.toLowerCase(), file]));
    const find = (reference: string) => byName.get(localName(reference).toLowerCase());
    const missing = new Set<string>();
    const names = libraries.flatMap(reference => find(reference) ? [reference] :
        reference.match(/"[^"]+"|'[^']+'|.*?\.mtl(?=\s|$)/gi)?.map(name => name.trim()) ?? [reference]);
    const selected = new Set(names.length ? names.flatMap(name => {
        const file = find(name);
        if (file) return [file];
        missing.add(localName(name));
        return [];
    }) : files.filter(file => /\.mtl$/i.test(file.name)));

    const images = new Map<File, ReturnType<typeof decodeTexture>>();
    const textures = new Set<Texture>();
    const loads: Promise<void>[] = [];
    class LocalTextureLoader extends TextureLoader {
        override load(reference: string) {
            const texture = new Texture();
            textures.add(texture);
            const file = find(reference);
            if (!file || /\.mtl$/i.test(file.name)) {
                missing.add(localName(reference));
                return texture;
            }
            let image = images.get(file);
            if (!image) {
                image = decodeTexture(file, signal);
                images.set(file, image);
            }
            loads.push(image.then(decoded => {
                texture.image = decoded;
                texture.needsUpdate = true;
            }, () => { missing.add(file.name); }));
            return texture;
        }
    }
    // Every texture request goes through the file selection, even when the MTL contains URLs.
    const manager = new LoadingManager().addHandler(/.*/, new LocalTextureLoader());
    const loader = new MTLLoader(manager);
    const creators = await Promise.all([...selected].map(async file => {
        try {
            const text = (await file.text()).replace(/^([ \t]*\S+)[ \t]+/gm, '$1 ');
            const creator = loader.parse(text, '');
            if (!Object.keys(creator.materialsInfo).length) missing.add(file.name);
            return creator;
        } catch { missing.add(file.name); }
    }));
    signal.throwIfAborted();
    const rendered = new Set<MeshPhongMaterial>();

    return {
        create(name: string, vertexColors: boolean, flatShading: boolean, uv: boolean) {
            const creator = creators.find(item => item && Object.hasOwn(item.materialsInfo, name));
            const definition = creator?.create(name);
            if (!(definition instanceof MeshPhongMaterial)) return;
            const material = definition.clone();
            material.side = DoubleSide;
            material.vertexColors = vertexColors;
            material.flatShading = flatShading;
            if (!uv) for (const slot of textureSlots) material[slot] = null;
            rendered.add(material);
            return material;
        },
        async ready() {
            await Promise.all(loads);
            const used = new Set<Texture>();
            for (const material of rendered) for (const slot of textureSlots) {
                const texture = material[slot];
                if (texture?.image) used.add(texture);
                else material[slot] = null;
            }
            for (const texture of textures) if (!used.has(texture)) texture.dispose();
            signal.throwIfAborted();
            return [...missing];
        },
    };
}
