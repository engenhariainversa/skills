import { FileText, Home, Settings, Users } from 'lucide-react';
import type { NavGroup } from '@repo/ui/shell/nav';

/**
 * Menu do app como dado. Ativo por prefixo (o item mais específico vence); a raiz só na rota exata.
 * Menu por papel: filtre aqui (`navFor(role)`) e passe o resultado ao AppShell. Esconder item não é
 * controle de acesso: a rota e a API checam o papel de novo.
 */
export function navFor(role: string): NavGroup[] {
  const groups: NavGroup[] = [
    {
      items: [
        { href: '/', label: 'Início', icon: Home },
        { href: '/itens', label: 'Itens', icon: FileText },
      ],
    },
    {
      label: 'Administração',
      items: [
        { href: '/pessoas', label: 'Pessoas', icon: Users },
        { href: '/configuracoes', label: 'Configurações', icon: Settings },
      ],
    },
  ];
  return role === 'admin' ? groups : groups.filter((g) => g.label !== 'Administração');
}
