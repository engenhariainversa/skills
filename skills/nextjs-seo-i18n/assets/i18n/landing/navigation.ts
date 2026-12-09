import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

/** `Link` com o prefixo de idioma certo. É client: exige NextIntlClientProvider no layout [locale]. */
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
