/**
 * Sidebar aberta ou recolhida: escolha por navegador, num cookie que o layout lê no servidor para
 * o primeiro HTML já sair com a largura certa (sem pular). O `SidebarProvider` do shadcn grava esse
 * cookie sozinho ao alternar (Ctrl/Cmd+B ou botão); o nome tem que ser o mesmo de
 * `SIDEBAR_COOKIE_NAME` em `components/sidebar.tsx`.
 *
 * Sem "use client": o layout (servidor) importa daqui.
 */
export const SIDEBAR_COOKIE = 'sidebar_state';

export function sidebarDefaultOpen(value: string | undefined): boolean {
  return value !== 'false';
}
