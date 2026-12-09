# Upload, storage e imagens

Assets: `assets/apps/backend/src/files/{sniff,files.controller,files.service}.ts`, `src/storage/storage.service.ts`, `src/media/images.ts`.

## Upload REST, fora do GraphQL

`POST /files`, multipart, campo `file`. Por quê fora do GraphQL: multipart puro é simples para web (`FormData`) e mobile; GraphQL upload exige spec extra, CSRF próprio e o Apollo recusa por padrão.

Model mínimo:

```prisma
model File {
  id           String   @id @default(uuid())
  ownerId      String
  storageKey   String   @unique
  mimeType     String
  size         Int
  originalName String
  createdAt    DateTime @default(now())
}
```

## Tipo real pelos bytes

1. `fileFilter` do multer recusa pelo `Content-Type` **declarado**, antes de ler o corpo (barato, recusa cedo).
2. O service chama `sniffMimeType(buffer)` (magic bytes de JPEG, PNG, GIF, WebP, PDF). `null` ou tipo diferente do aceito → `FILE_TYPE_UNSUPPORTED`.
3. O que fica no banco e volta no `Content-Type` do download é o tipo **real**. A extensão no disco vem do tipo real, nunca do nome enviado.

SVG não entra como imagem de usuário: é XML com script.

## Limite em duas camadas, igual ao nginx

- `MAX_UPLOAD_BYTES` (maior teto entre os tipos) = `limits.fileSize` do multer = `client_max_body_size` do nginx da API. Mudou um, mude os três. Se o nginx for menor, o cliente recebe 413 HTML do nginx em vez do problem+json.
- Teto **por tipo** (imagem 10 MB, PDF 25 MB) conferido no service, depois do sniff.
- O 413 do multer ("File too large", em inglês) vira `FILE_TOO_LARGE` no `ProblemFilter` (`HttpException` 413).
- `limits.files: 1`: um arquivo por requisição.

## Storage sem path traversal

`StorageService`: raiz em `UPLOADS_DIR` (volume nomeado no compose, skill `monorepo-setup`). Chave relativa `<pasta>/<uuid>.<ext>` vai para o banco.

- O nome do arquivo do usuário **nunca** entra no caminho (vai para `originalName`, só exibição).
- `pathOf(key)`: `resolve(root, key)` tem que começar com `root + sep`. Só `startsWith(root)` deixa `../uploads2/x` passar quando existe uma pasta irmã com prefixo igual.
- `writeFile(..., { flag: 'wx' })`: nunca sobrescreve.
- Trocar por S3/R2 é reimplementar `save/read/remove` mantendo a chave.

## Download com Bearer

- `GET /files/:id` exige `Authorization: Bearer`. **Nunca token na query string** (vai para log do proxy, histórico e `Referer`).
- O cliente baixa com `fetch` + `blob()` e `URL.createObjectURL` para exibir ou salvar.
- Arquivo de outro dono responde `NOT_FOUND`. Regra de "quem mais pode ler" (o gestor vê o arquivo do membro) entra no `getForRead`, registrada pelo módulo de domínio.
- Headers: `X-Content-Type-Options: nosniff`, `Content-Disposition` com `filename*=UTF-8''<encodeURIComponent>`, `Cache-Control: private`.

## Imagens com sharp

Para imagem pública (foto de post, avatar), `storeImage(uploadsDir, ownerId, buffer)`:

- `sharp(buffer, { failOn: 'error', limitInputPixels: 80_000_000 })`: arquivo corrompido e bomba de descompressão falham cedo.
- Formato pelos bytes (`metadata().format`), não pelo header.
- `.rotate()` aplica a orientação EXIF; a saída não leva metadata (GPS e câmera somem).
- Larguras fixas (640, 1024, 1600), **nunca ampliadas**, em WebP e AVIF. Um og:image 1200×630 em JPEG se a imagem vai para compartilhamento.
- **Chave = hash(dono + bytes)**: mesma foto, mesma URL; o arquivo nunca muda depois de gravado. Dois donos nunca dividem arquivo que um deles apague.
- Servido com cache longo:

```ts
app.useStaticAssets(uploadsDir, {
  prefix: '/media/',
  immutable: true,
  maxAge: '365d',
  index: false,
  dotfiles: 'deny',
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  },
});
```

O front monta `<picture>` com `srcset` das larguras e `type="image/avif"` antes do WebP.

- `sharp` é binário nativo: instale na imagem de produção (Dockerfile com `pnpm install` na mesma plataforma do runtime) e confira que o pacote está em `dependencies` do backend.
- Teste que não confere a mídia usa imagem de 1×1 ou stub sem encoding: AVIF é lento sob CPU limitada da CI.
