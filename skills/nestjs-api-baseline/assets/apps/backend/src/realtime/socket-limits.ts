import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { GraphQLModule } from '@nestjs/graphql';

/** Maior frame aceito no WebSocket do GraphQL. Um maior fecha o socket com 1009. */
export const WS_MAX_PAYLOAD_BYTES = 64 * 1024;

interface SocketServer {
  options?: { maxPayload?: number };
}

/**
 * O `@nestjs/graphql` cria os servidores `ws` sozinho e não aceita opções: eles ficam com o
 * `maxPayload` padrão do `ws` (100 MiB), para qualquer cliente, antes de qualquer auth. O `ws`
 * lê `server.options.maxPayload` a cada upgrade, então ajustar nas instâncias basta.
 *
 * As instâncias são internas ao driver (`graphQlAdapter._subscriptionService.wss`). Se um upgrade
 * do pacote mover isso, a API se recusa a subir em vez de rodar sem limite.
 * Registre como provider no AppModule. Confira o caminho interno a cada upgrade do @nestjs/graphql.
 */
@Injectable()
export class SocketLimits implements OnApplicationBootstrap {
  private readonly logger = new Logger(SocketLimits.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  onApplicationBootstrap(): void {
    const graphql = this.moduleRef.get(GraphQLModule, { strict: false }) as unknown as {
      graphQlAdapter?: { _subscriptionService?: { wss?: SocketServer; subTransWs?: SocketServer } };
    };
    const service = graphql?.graphQlAdapter?._subscriptionService;
    if (!service?.wss?.options) {
      throw new Error('Não achei o servidor WebSocket do GraphQL para aplicar maxPayload (o @nestjs/graphql mudou?). Recusando subir sem limite.');
    }
    for (const server of [service.wss, service.subTransWs]) if (server?.options) server.options.maxPayload = WS_MAX_PAYLOAD_BYTES;
    this.logger.log(`WebSocket /graphql: maxPayload ${WS_MAX_PAYLOAD_BYTES} bytes`);
  }
}
