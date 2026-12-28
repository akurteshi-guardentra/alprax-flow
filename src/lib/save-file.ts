import { isNativeApp } from '@/lib/native/platform';

const FOLDER = 'to-share';

/** Copies made for the share sheet hold personal data, so they don't stay on the phone. */
export async function clearSavedFiles(): Promise<void> {
  if (!isNativeApp()) return;
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  await Filesystem.rmdir({ path: FOLDER, directory: Directory.Cache, recursive: true }).catch(() => { /* There is none. */ });
}

/** Downloads a JSON file. The phone apps can't, so there the person picks a place in the share sheet. */
export async function saveFile(name: string, content: string): Promise<void> {
  if (isNativeApp()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const { uri } = await Filesystem.writeFile({ path: `${FOLDER}/${name}`, data: content, directory: Directory.Cache, encoding: Encoding.UTF8, recursive: true });
    // The other app may still be reading, so the copy goes away the next time Alprax starts.
    // Closing the share sheet isn't a failure.
    await Share.share({ files: [uri] }).catch(reason => { if (!/cancel/i.test(String(reason?.message))) throw reason; });
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
