// Folder workflow. Full read/write folder access via the File System Access API
// (Chrome/Edge); graceful fallback to a multi-file picker + downloads elsewhere.

import { isImageName } from './image-io.js';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a, b) => collator.compare(a.name, b.name);

export function supportsDirectoryPicker() {
  return typeof window.showDirectoryPicker === 'function';
}

// Open a real folder and list its top-level images (the `edited` output
// subfolder is a directory, so it is naturally skipped).
export async function pickDirectory() {
  const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
  const items = [];
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'file' && isImageName(entry.name)) {
      items.push({ name: entry.name, handle: entry });
    }
  }
  items.sort(byName);
  return { dirHandle, items };
}

export async function fileFromItem(item) {
  if (item.handle) return item.handle.getFile(); // FS Access
  return item.file;                              // fallback (already a File)
}

// Write the edited bytes into an `edited` subfolder, leaving originals untouched.
export async function saveToEdited(dirHandle, filename, blob) {
  const editedDir = await dirHandle.getDirectoryHandle('edited', { create: true });
  const fileHandle = await editedDir.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

// Fallback: turn a FileList (from <input multiple webkitdirectory> or multi-select)
// into the same item shape, images only, sorted.
export function itemsFromFileList(fileList) {
  const items = [];
  for (const file of fileList) {
    if (isImageName(file.name)) items.push({ name: file.name, file });
  }
  items.sort(byName);
  return items;
}
