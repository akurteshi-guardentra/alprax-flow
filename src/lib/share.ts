import { toast } from 'sonner';
import { t } from '@/lib/language';

/** Opens the phone's share sheet, or copies the text where there is none. */
export async function shareText(title: string, text: string, copied: string): Promise<void> {
  try {
    if (navigator.share) await navigator.share({ title, text });
    else {
      await navigator.clipboard.writeText(text);
      toast.success(copied);
    }
  } catch (reason) {
    if (!(reason instanceof DOMException && reason.name === 'AbortError')) toast.error(t("That couldn't be shared. Please try again."));
  }
}

export async function copyText(text: string, copied: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(copied);
  } catch {
    toast.error(t("That couldn't be copied. Please try again."));
  }
}
