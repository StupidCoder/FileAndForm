const modelExtensions = ['.glb', '.stl', '.obj'];
const materialExtensions = ['.mtl', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.avif'];

export const objMaterialAccept = materialExtensions.join(',');
export const modelAccept = [...modelExtensions, ...materialExtensions].join(',');

export function isModelFile(file: File) {
    return modelExtensions.some(extension => file.name.toLowerCase().endsWith(extension));
}

export function isOBJMaterialFile(file: File) {
    return materialExtensions.some(extension => file.name.toLowerCase().endsWith(extension));
}
