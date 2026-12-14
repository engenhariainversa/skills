'use client';

import { AlertTriangle, Check, Info, Plus, Trash2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { Badge } from '@repo/ui/components/badge';
import { Button } from '@repo/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@repo/ui/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@repo/ui/components/dialog';
import { Input } from '@repo/ui/components/input';
import { Label } from '@repo/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@repo/ui/components/select';
import { Skeleton } from '@repo/ui/components/skeleton';
import { Switch } from '@repo/ui/components/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@repo/ui/components/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@repo/ui/components/tabs';

/** Nav de cada papel, só para a moldura. No app real venha do mesmo `nav.ts` do shell. */
const NAV_BY_ROLE: Record<string, string[]> = {
  admin: ['Início', 'Pessoas', 'Cobranças', 'Configurações'],
  membro: ['Início', 'Minhas tarefas'],
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** Estado = cor + ícone + texto. Nunca só a cor (daltonismo, impressão em P&B). */
function Status({ kind, children }: { kind: 'success' | 'warning' | 'danger' | 'info'; children: ReactNode }) {
  const Icon = { success: Check, warning: AlertTriangle, danger: X, info: Info }[kind];
  const tone = {
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-danger-soft text-danger',
    info: 'bg-info-soft text-info',
  }[kind];
  return (
    <span className={`inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium ${tone}`}>
      <Icon className="size-3.5" aria-hidden="true" />
      {children}
    </span>
  );
}

function Components() {
  return (
    <div className="space-y-10">
      <Section title="Botões">
        <div className="flex flex-wrap items-center gap-3">
          <Button>
            <Plus aria-hidden="true" /> Criar item
          </Button>
          <Button variant="outline">Secundário</Button>
          <Button variant="ghost">Discreto</Button>
          <Button variant="destructive">
            <Trash2 aria-hidden="true" /> Excluir
          </Button>
          <Button disabled>Desabilitado</Button>
        </div>
        <p className="text-sm text-muted-foreground">Um primário por tela. Vermelho só na confirmação de algo destrutivo.</p>
      </Section>

      <Section title="Campos">
        <div className="grid max-w-md gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="cat-nome">Nome</Label>
            <Input id="cat-nome" placeholder="Como aparece para os outros" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cat-email">E-mail</Label>
            <Input id="cat-email" defaultValue="sem-arroba" aria-invalid="true" aria-describedby="cat-email-erro" />
            <p id="cat-email-erro" className="text-sm text-danger">
              Use um e-mail válido.
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cat-plano">Plano</Label>
            <Select>
              <SelectTrigger id="cat-plano">
                <SelectValue placeholder="Escolha" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="mensal">Mensal</SelectItem>
                <SelectItem value="anual">Anual</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="cat-aviso" defaultChecked />
            <Label htmlFor="cat-aviso">Receber avisos</Label>
          </div>
        </div>
      </Section>

      <Section title="Estados">
        <div className="flex flex-wrap gap-2">
          <Status kind="success">Pago</Status>
          <Status kind="warning">Vence em 3 dias</Status>
          <Status kind="danger">Atrasado</Status>
          <Status kind="info">Novo</Status>
          <Badge variant="outline">Rascunho</Badge>
        </div>
      </Section>

      <Section title="Card, tabela e carregando">
        <Card>
          <CardHeader>
            <CardTitle>Resumo</CardTitle>
            <CardDescription>Borda fina, sem sombra.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Primeiro</TableCell>
                  <TableCell className="text-right tabular-nums">R$ 120,00</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Segundo</TableCell>
                  <TableCell className="text-right tabular-nums">R$ 8,50</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <div className="mt-4 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
            </div>
          </CardContent>
        </Card>
      </Section>

      <Section title="Sobreposições">
        <div className="flex flex-wrap gap-3">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Abrir diálogo</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Excluir item?</DialogTitle>
                <DialogDescription>Não dá para desfazer.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline">Cancelar</Button>
                <Button variant="destructive">Excluir</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Button variant="outline" onClick={() => toast.success('Salvo.')}>
            Mostrar aviso
          </Button>
        </div>
        <Tabs defaultValue="a" className="max-w-md">
          <TabsList>
            <TabsTrigger value="a">Geral</TabsTrigger>
            <TabsTrigger value="b">Avançado</TabsTrigger>
          </TabsList>
          <TabsContent value="a" className="text-sm text-muted-foreground">
            Conteúdo da aba geral.
          </TabsContent>
          <TabsContent value="b" className="text-sm text-muted-foreground">
            Conteúdo da aba avançada.
          </TabsContent>
        </Tabs>
      </Section>
    </div>
  );
}

/**
 * Com `role`, o catálogo aparece dentro de uma moldura de painel (sidebar + topbar h-14) com o nav
 * daquele papel: dá para ver o componente no contexto em que ele vai morar.
 */
export function Catalog({ role }: { role: string | null }) {
  if (!role) return <Components />;
  return (
    <div className="flex min-h-[32rem] overflow-hidden rounded-lg border">
      <aside className="w-56 shrink-0 border-r bg-sidebar p-2 text-sidebar-foreground">
        <div className="flex h-12 items-center px-2 font-semibold">{'<Nome do App>'}</div>
        <ul className="space-y-1 text-sm">
          {(NAV_BY_ROLE[role] ?? []).map((label, i) => (
            <li
              key={label}
              className={`rounded-md px-2 py-1.5 ${i === 0 ? 'bg-sidebar-accent font-medium' : 'text-muted-foreground'}`}
            >
              {label}
            </li>
          ))}
        </ul>
      </aside>
      <div className="min-w-0 flex-1">
        {/* Navbar no padrão do shell: título + descrição à esquerda, ação primária à direita; o conteúdo não tem título. */}
        <div className="flex h-14 items-center justify-between gap-2 border-b px-6">
          <div className="flex min-w-0 flex-col justify-center">
            <span className="truncate text-base leading-tight font-semibold">Catálogo</span>
            <span className="hidden truncate text-xs leading-tight text-muted-foreground md:block">
              Componentes do @repo/ui nos estados que importam.
            </span>
          </div>
          <Button size="sm">
            <Plus aria-hidden="true" /> Novo item
          </Button>
        </div>
        <div className="p-6">
          <Components />
        </div>
      </div>
    </div>
  );
}
