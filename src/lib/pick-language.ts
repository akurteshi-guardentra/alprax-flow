import { toast } from 'sonner';
import { chooseLanguage, t, type Language } from './language';

/** Changes the language, or says why it stayed the same. */
export const pickLanguage = (language: Language) => chooseLanguage(language).catch(() => {
  toast.error(t("The language couldn't be changed. Check your connection."));
});
